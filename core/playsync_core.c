#include "playsync_core.h"
#include "quickjs.h"
#include "playsync_js.h" /* made by build.js: playsync's own .js files as text */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* The rules come from the server a player chose to join, so they get no
 * access to files or the network, and limits on memory and time. */
#define MEMORY_LIMIT (128u * 1024 * 1024)
#define STACK_LIMIT (256u * 1024)
#define SLOWEST_CALL 0.25 /* seconds */

struct playsync_core {
	JSRuntime *rt;
	JSContext *ctx;
	char *result;
	double started;
};

static double seconds(void) {
	struct timespec t;
	timespec_get(&t, TIME_UTC);
	return (double)t.tv_sec + t.tv_nsec / 1e9;
}

static int interrupted(JSContext *ctx, void *opaque) {
	playsync_core *core = opaque;
	(void)ctx;
	return seconds() - core->started > SLOWEST_CALL;
}

static char *copy_text(const char *prefix, const char *text) {
	size_t a = strlen(prefix), b = strlen(text);
	char *out = malloc(a + b + 1);
	if (!out) return NULL;
	memcpy(out, prefix, a);
	memcpy(out + a, text, b + 1);
	return out;
}

static JSValue call_js(JSContext *ctx, const char *function, const char *argument) {
	JSValue global = JS_GetGlobalObject(ctx);
	JSValue api = JS_GetPropertyStr(ctx, global, "playsync");
	JSValue fn = JS_GetPropertyStr(ctx, api, function);
	JSValue arg = JS_NewString(ctx, argument);
	JSValue r = JS_Call(ctx, fn, api, 1, (JSValueConst *)&arg);
	JS_FreeValue(ctx, arg);
	JS_FreeValue(ctx, fn);
	JS_FreeValue(ctx, api);
	JS_FreeValue(ctx, global);
	return r;
}

static JSModuleDef *load_module(JSContext *ctx, const char *name, void *opaque) {
	const char *source = NULL;
	JSValue found = JS_UNDEFINED, module;
	(void)opaque;
	for (size_t i = 0; i < sizeof playsync_files / sizeof *playsync_files; i++)
		if (!strcmp(playsync_files[i].name, name)) source = playsync_files[i].text;
	if (!source) {
		found = call_js(ctx, "source", name);
		if (JS_IsException(found)) return NULL;
		if (JS_IsString(found)) source = JS_ToCString(ctx, found);
		if (!source) {
			JS_FreeValue(ctx, found);
			JS_ThrowReferenceError(ctx, "the rules import \"%s\", which the server did not send", name);
			return NULL;
		}
	}
	module = JS_Eval(ctx, source, strlen(source), name, JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
	if (!JS_IsUndefined(found)) {
		JS_FreeCString(ctx, source);
		JS_FreeValue(ctx, found);
	}
	if (JS_IsException(module)) return NULL;
	JSModuleDef *m = JS_VALUE_GET_PTR(module);
	JS_FreeValue(ctx, module); /* the context keeps it alive */
	return m;
}

static void run_jobs(playsync_core *core) {
	JSContext *ctx;
	while (JS_ExecutePendingJob(core->rt, &ctx) > 0) {}
}

playsync_core *playsync_new(void) {
	static const char start[] = "import 'playsync/glue.js';";
	playsync_core *core = calloc(1, sizeof *core);
	if (!core) return NULL;
	core->started = seconds();
	core->rt = JS_NewRuntime();
	if (!core->rt) { free(core); return NULL; }
	JS_SetMemoryLimit(core->rt, MEMORY_LIMIT);
	JS_SetMaxStackSize(core->rt, STACK_LIMIT);
	JS_SetInterruptHandler(core->rt, interrupted, core);
	JS_SetModuleLoaderFunc(core->rt, NULL, load_module, NULL);
	core->ctx = JS_NewContext(core->rt);
	if (!core->ctx) { playsync_free(core); return NULL; }
	JSValue r = JS_Eval(core->ctx, start, strlen(start), "start.js", JS_EVAL_TYPE_MODULE);
	int failed = JS_IsException(r);
	JS_FreeValue(core->ctx, r);
	run_jobs(core);
	if (failed) { playsync_free(core); return NULL; }
	return core;
}

void playsync_free(playsync_core *core) {
	if (!core) return;
	if (core->ctx) JS_FreeContext(core->ctx);
	JS_FreeRuntime(core->rt);
	free(core->result);
	free(core);
}

const char *playsync_call(playsync_core *core, const char *function, const char *argument) {
	JSContext *ctx = core->ctx;
	JS_UpdateStackTop(core->rt); /* the engine may call from another thread */
	core->started = seconds();
	free(core->result);
	core->result = NULL;
	JSValue r = call_js(ctx, function, argument);
	int failed = JS_IsException(r);
	if (failed) { JS_FreeValue(ctx, r); r = JS_GetException(ctx); }
	else run_jobs(core);
	const char *text = JS_ToCString(ctx, r);
	core->result = copy_text(failed ? "!" : "", text ? text : failed ? "unknown error" : "");
	if (text) JS_FreeCString(ctx, text);
	JS_FreeValue(ctx, r);
	return core->result ? core->result : "!out of memory";
}
