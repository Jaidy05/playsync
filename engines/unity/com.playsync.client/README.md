# playsync for Unity

For Unity 2021.3 or later, C#. Instructions for people and for AI coding assistants. Read `AGENTS.md` first: it explains how to write the rules.

**Tested** with Unity 6000.7: in the editor, in Windows builds and in web builds. Not tried yet: older Unity versions, Mac and Linux builds, IL2CPP on Windows, and phones.

## How it fits together

- **The rules** (movement, hits, scores, rounds) are in `Server/public/game.js`. They run on the server, in JavaScript.
- **Unity draws** the result and sends the player's controls. Graphics, sound, animation, camera and menus are normal Unity.
- Do not decide anything in Unity, and do not use Netcode, Mirror, or a Rigidbody to move things that other players see. The server does not run Unity, so walls and hits must be worked out in `game.js`.

## Run it

```
cd Server
npm install github:Jaidy05/playsync
npx playsync check       # test the rules. Do this until it says PASSED
npx playsync dev         # start the server, then press Play in Unity
```

To see the example, create an empty GameObject, drag `Assets/CoinDash.cs` onto it and press Play. `npx playsync join "<invite link>"` adds a computer player, and the invite link opens a browser player.

`Server/public/index.html` is an example browser version of the example rules. Friends who open an invite link see it, so when you change the rules, redraw it to match (see `AGENTS.md`).

## Use it

Add the **Playsync Net** component to a GameObject. It joins when the scene starts. Its settings: **Server** (`http://localhost:3000`, where `playsync dev` runs), **Room** (empty for a new one), **Player Name**, **Join On Start**, and **Instant** (controls answer at once). Next to it:

```csharp
using Playsync;
using UnityEngine;
using UnityEngine.InputSystem;

[RequireComponent(typeof(PlaysyncNet))]
public class Game : MonoBehaviour
{
    public GameObject playerPrefab;
    public Transform players;
    PlaysyncNet net;

    void Start()
    {
        net = GetComponent<PlaysyncNet>();                         // connect events in Awake or Start, or you may miss Joined
        net.Client.Joined += me => Debug.Log("I am " + me + " in room " + net.Client.Room);
        net.Client.Event += (name, data) => { };                   // ctx.emit(): sounds, effects
    }

    void Update()
    {
        var keys = Keyboard.current;
        float x = (keys.dKey.isPressed ? 1 : 0) - (keys.aKey.isPressed ? 1 : 0);
        net.SetInput(new { x });                                   // controls that are held
        if (Mouse.current.leftButton.wasPressedThisFrame)
            net.Act("shoot", new { angle = 1.5f });                // moves that happen once

        var state = net.View;                                      // draw only this. Read it after SetInput and Act
        if (state == null) return;                                 // not joined yet
        net.MatchObjects(players, state["players"], playerPrefab, (body, p, id) =>
            body.transform.position = new Vector3((float)p["x"], (float)p["y"], 0));
    }
}
```

| On `PlaysyncNet` | |
|---|---|
| `Join(address, room)` | For a menu: untick **Join On Start** first. An empty room makes a new one, `"quick"` matches strangers. An invite link includes its room |
| `View` | The state to draw this frame, with smooth movement |
| `State` | What the server last confirmed, for scores, menus and turns. Never change it |
| `SetInput(new {...})`, `Act(name, payload)` | The names come from `input` and `actions` in `game.js` |
| `MatchObjects(parent, things, prefab, draw)` | Keeps one copy of a prefab per player, bullet, enemy... |
| `Me`, `ShareUrl` | Your player id, and the invite link |
| `CopyInvite()` | Puts the invite link on the clipboard. `GUIUtility.systemCopyBuffer` does not work in a browser |

| On `net.Client` | |
|---|---|
| `Joined(me)`, `Changed(state)`, `Event(name, data)` | |
| `Rejected(action, reason)`, `Failed(message)`, `Disconnected()`, `Reconnected()` | |
| `Room`, `Players`, `Connected`, `IsInstant`, `Leave()` | |
| `Info` | Facts about the game: `name`, `tickRate`, `input`, `actions`, `maxPlayers` |

## Play it in a browser

In Unity, choose **Playsync > Build for Web**. The first time takes several minutes. It needs Unity's Web Build Support, which Unity Hub adds under Installs. The build goes to `Server/public/play`, so your playsync server hosts it:

- `npx playsync dev`: play at `http://localhost:3000/play/`
- `npx playsync share`: prints a public link to it for your friends

The page joins the server it came from, and the room in its own link. Leave **Server** at `http://localhost:3000` for this. Any other address you set there is used as it is. The game fills the browser window, unless your project has its own web template.

Invite links from a web player open the web version. Links from the Unity editor or a Windows game open `Server/public/index.html`. To send those players to the web version too, make that file: `<script>location.replace('/play/' + location.search)</script>`

## Good to know

- Unity has two input systems, and a project may have only one. The code above is for the new one (most Unity 6 templates). If `UnityEngine.InputSystem` is not found, use `Input.GetAxisRaw("Horizontal")` and `Input.GetMouseButtonDown(0)`; if those throw an error, use the new one. `Assets/CoinDash.cs` supports both.
- **Everything bright pink?** That is a missing material, not playsync. Shapes made in code with `CreatePrimitive` need a material from your project, or `new Material(Shader.Find("Sprites/Default"))`. In web builds they also need their collider types named in a script, as `Assets/CoinDash.cs` does; prefabs have neither problem.
- State is JSON (Newtonsoft `JObject`): read it with `(float)p["x"]`, `(int)p["score"]`, `(string)p["name"]`.
- For a countdown, keep the seconds left in the state.
- Rotation is smoothed if the field is called `angle` or `rotation`, in radians. Unity uses degrees: multiply by `Mathf.Rad2Deg`.
- Always show the room code or a "Copy invite" button that calls `net.CopyInvite()`.
- **Controls answer at once** on Windows, Mac, Linux and in web builds, because the player's device also runs the rules. In phone apps, and in games with `secret` or `view`, the game still works but your own character answers after about a tenth of a second plus the ping. `net.Client.IsInstant` tells you which.
- **For the quickest controls:** in `Update`, call `SetInput` and `Act` before you read `View`. In a fast game, set `tickRate: 60` in the rules: it costs the server twice the work, and controls answer sooner.
- Shooters: set `lagCompensation: true` in the rules, use `ctx.seenBy()` as `AGENTS.md` explains, and aim using what `View` shows.
- To update playsync, close Unity, then run `npx playsync unity` in the project again.
- Before you build the game, set **Server** to where your server is online. `npx playsync share` gives a temporary address for playtests.
- iOS and Android refuse plain `http://` addresses in builds by default: use an `https://` one. For IL2CPP builds keep Managed Stripping Level at Minimal, or `new { ... }` arrives empty.
