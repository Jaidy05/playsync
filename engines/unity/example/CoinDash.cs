using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using Playsync;
using UnityEngine;

/// <summary>
/// Coin Dash, drawn by Unity. The rules are in Server/public/game.js and run on
/// the server. This only sends controls and draws what comes back. Drag it onto
/// an empty GameObject and press Play; it makes everything else itself.
/// </summary>
[RequireComponent(typeof(PlaysyncNet))]
public class CoinDash : MonoBehaviour
{
    private const float Scale = 0.02f; // 50 units in the rules are 1 in Unity

    // CreatePrimitive needs these. Web builds leave out what no script mentions.
    private static readonly Type[] Needed = { typeof(BoxCollider), typeof(SphereCollider), typeof(MeshFilter), typeof(MeshRenderer) };

    private PlaysyncNet _net;
    private GameObject _playerShape, _coin;
    private Transform _players;
    private string _status = "Joining...";

    private void Start()
    {
        _net = GetComponent<PlaysyncNet>();
        _net.Client.Joined += me => _status = "Room " + _net.Client.Room;
        _net.Client.Failed += why => _status = why;
        _net.Client.Disconnected += () => _status = "Connection lost. Trying again...";
        _net.Client.Reconnected += () => _status = "Room " + _net.Client.Room;

        _players = new GameObject("Players").transform;
        _playerShape = Shape(PrimitiveType.Cube, 32);
        _playerShape.SetActive(false);
        _coin = Shape(PrimitiveType.Sphere, 24);
        _coin.GetComponent<Renderer>().material.color = Color.yellow;

        var view = Camera.main;
        if (view == null) return;
        view.transform.position = new Vector3(0, 0, -10);
        view.transform.rotation = Quaternion.Euler(0, 0, 0);
        view.orthographic = true;
        view.orthographicSize = 6;
    }

    private void Update()
    {
        var move = Move();
        _net.SetInput(new { move.x, y = -move.y }); // down is positive in these rules

        var state = _net.View;
        if (state == null) return; // not joined yet
        _coin.transform.position = Place(state["coin"]);
        _net.MatchObjects(_players, state["players"], _playerShape, (body, p, id) =>
        {
            body.SetActive(true);
            body.transform.position = Place(p);
            body.GetComponent<Renderer>().material.color = Color.HSVToRGB((float)p["hue"] / 360, 0.7f, 0.9f);
        });
    }

    // The usual material of these shapes turns pink in builds of some projects.
    // This one works in every render pipeline.
    private static GameObject Shape(PrimitiveType type, float size)
    {
        if (Needed.Length == 0) return null;
        var shape = GameObject.CreatePrimitive(type);
        shape.transform.localScale = Vector3.one * (size * Scale);
        shape.GetComponent<Renderer>().material = new Material(Shader.Find("Sprites/Default"));
        return shape;
    }

    private static Vector3 Place(JToken p) => new Vector3(((float)p["x"] - 400) * Scale, (250 - (float)p["y"]) * Scale, 0);

    // Works with Unity's old and new input systems.
    private static Vector2 Move()
    {
#if ENABLE_INPUT_SYSTEM && !ENABLE_LEGACY_INPUT_MANAGER
        var k = UnityEngine.InputSystem.Keyboard.current;
        if (k == null) return new Vector2(0, 0);
        float Axis(bool less, bool more) => (more ? 1 : 0) - (less ? 1 : 0);
        return new Vector2(
            Axis(k.aKey.isPressed || k.leftArrowKey.isPressed, k.dKey.isPressed || k.rightArrowKey.isPressed),
            Axis(k.sKey.isPressed || k.downArrowKey.isPressed, k.wKey.isPressed || k.upArrowKey.isPressed));
#else
        return new Vector2(Input.GetAxisRaw("Horizontal"), Input.GetAxisRaw("Vertical"));
#endif
    }

    private void OnGUI()
    {
        GUI.Label(new Rect(12, 10, 600, 24), _status);
        if (_net.State == null) return;
        if (GUI.Button(new Rect(12, 36, 110, 26), "Copy invite"))
        {
            GUIUtility.systemCopyBuffer = _net.ShareUrl;
            _status = "Room " + _net.Client.Room + ": link copied";
        }
        var lines = new List<string>();
        foreach (var p in ((JObject)_net.State["players"]).Properties()) lines.Add($"{p.Value["name"]}: {(int)p.Value["score"]}");
        GUI.Label(new Rect(12, 70, 300, 400), string.Join("\n", lines));
    }
}
