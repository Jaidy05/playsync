# Instant controls inside game engines

`playsync_core.c` holds a small JavaScript engine ([QuickJS](https://github.com/quickjs-ng/quickjs)) and playsync's own client code, behind three plain C functions. `godot.c` offers it to Godot. Unity and Unreal can use the same core.

The plugins contain a copy of `client-core.js`, `game.js`, `room.js` and `util.js`. After changing any of those, or anything here, rebuild: see the top of `build.js`. `npm test` fails if you forget.
