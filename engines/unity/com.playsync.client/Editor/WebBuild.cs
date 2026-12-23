using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace Playsync.Editor
{
    /// <summary>Builds the web version into the folder that the playsync server hosts.</summary>
    public static class WebBuild
    {
        private const string Folder = "Server/public/play";

        [MenuItem("Playsync/Build for Web")]
        public static void Build()
        {
            if (!BuildPipeline.IsBuildTargetSupported(BuildTargetGroup.WebGL, BuildTarget.WebGL))
            {
                Tell("Unity's web module is missing. In Unity Hub, open Installs, choose Add modules on this version, and tick Web Build Support.", true);
                return;
            }
            if (!Application.isBatchMode && !EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
            // An open scene that is not in the build list is most likely the game.
            var open = EditorSceneManager.GetActiveScene().path;
            if (!scenes.Contains(open)) scenes = new[] { open };
            if (string.IsNullOrEmpty(open)) { Tell("Save your scene first.", true); return; }

            // Browsers refuse Unity's usual Brotli files without https, such as from
            // another computer in the house. Gzip works everywhere.
            var compression = PlayerSettings.WebGL.compressionFormat;
            BuildReport report;
            try
            {
                PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Gzip;
                Directory.CreateDirectory(Folder);
                report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
                {
                    scenes = scenes,
                    locationPathName = Folder,
                    target = BuildTarget.WebGL,
                    targetGroup = BuildTargetGroup.WebGL,
                });
            }
            finally { PlayerSettings.WebGL.compressionFormat = compression; }
            if (report.summary.result != BuildResult.Succeeded) { Tell("The web build failed. The Console says why.", true); return; }
            // Unity's own page shows the game in a small box. Fill the window instead.
            // A project with its own web template keeps its page as it is.
            if (PlayerSettings.WebGL.template.StartsWith("APPLICATION:")) FillWindow(Path.Combine(Folder, "index.html"));
            Tell($"Built {string.Join(", ", scenes)}.\n\nRun \"npx playsync dev\" in the Server folder, then open http://localhost:3000/play/", false);
        }

        private static void FillWindow(string page)
        {
            const string style = "<style>html,body{margin:0;height:100%;overflow:hidden;background:#1a1d22}"
                + "#unity-container{position:static!important;transform:none!important}"
                + "#unity-canvas{display:block;outline:none;width:100vw!important;height:100vh!important}"
                + "#unity-footer{display:none!important}</style>";
            var html = File.ReadAllText(page);
            if (!html.Contains(style)) File.WriteAllText(page, html.Replace("</head>", style + "</head>"));
        }

        private static void Tell(string message, bool problem)
        {
            if (problem) Debug.LogError("playsync: " + message); else Debug.Log("playsync: " + message);
            if (!Application.isBatchMode) EditorUtility.DisplayDialog("Playsync", message, "OK");
        }
    }
}
