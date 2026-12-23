using System;
using System.Runtime.InteropServices;
using System.Text;

namespace Playsync
{
    /// <summary>
    /// Runs the game's rules and playsync's own prediction code on this device
    /// (see core/ in playsync), so controls answer at once.
    /// </summary>
    internal sealed class Core : IDisposable
    {
        [DllImport(Plugin)] private static extern IntPtr playsync_new();
        [DllImport(Plugin)] private static extern void playsync_free(IntPtr core);
        [DllImport(Plugin)] private static extern IntPtr playsync_call(IntPtr core, byte[] function, byte[] argument);

        // Not "playsync": on Windows that is the same file name as our own Playsync.dll.
        private const string Plugin = "playsync_core";

        private IntPtr _core;

        /// <summary>Null where the plugin does not exist, such as on phones.</summary>
        public static Core TryCreate()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            return null;
#else
            try
            {
                var core = playsync_new();
                return core == IntPtr.Zero ? null : new Core { _core = core };
            }
            catch (Exception e) when (e is DllNotFoundException || e is EntryPointNotFoundException || e is BadImageFormatException)
            {
                return null;
            }
#endif
        }

        /// <summary>Returns text. It starts with "!" if the rules failed.</summary>
        public string Call(string function, string argument)
        {
            if (_core == IntPtr.Zero) return "!closed";
            return Marshal.PtrToStringUTF8(playsync_call(_core, Text(function), Text(argument)));
        }

        private static byte[] Text(string s) => Encoding.UTF8.GetBytes(s + "\0");

        public void Dispose()
        {
            if (_core != IntPtr.Zero) playsync_free(_core);
            _core = IntPtr.Zero;
        }
    }
}
