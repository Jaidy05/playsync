/* Runs playsync's prediction code inside a game engine. Plain C, so Godot,
 * Unity and Unreal can all use it. Use one instance from one thread at a time. */
#pragma once
#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32)
#define PLAYSYNC_API __declspec(dllexport)
#else
#define PLAYSYNC_API __attribute__((visibility("default")))
#endif

typedef struct playsync_core playsync_core;

PLAYSYNC_API playsync_core *playsync_new(void);
PLAYSYNC_API void playsync_free(playsync_core *core);

/* Calls one of the functions in src/glue.js with a UTF-8 text argument. Returns
 * UTF-8 text that stays valid until the next call. If the game's code failed,
 * it starts with "!" followed by the reason. */
PLAYSYNC_API const char *playsync_call(playsync_core *core, const char *function, const char *argument);

#ifdef __cplusplus
}
#endif
