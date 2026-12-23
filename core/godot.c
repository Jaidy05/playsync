/* Offers playsync_core to Godot as the class PlaysyncCore, with one method:
 * run(function: String, argument: String) -> String. Needs Godot 4.2 or later. */
#include "gdextension_interface.h"
#include "playsync_core.h"
#include <stdlib.h>

/* String and StringName are one pointer wide. */
typedef struct { void *p; } text_t;

static GDExtensionClassLibraryPtr library;
static GDExtensionInterfaceStringNewWithUtf8Chars string_new;
static GDExtensionInterfaceStringToUtf8Chars string_read;
static GDExtensionInterfaceStringNameNewWithLatin1Chars name_new;
static GDExtensionInterfaceClassdbConstructObject construct;
static GDExtensionInterfaceObjectSetInstance set_instance;
static GDExtensionInterfaceClassdbRegisterExtensionClass2 register_class;
static GDExtensionInterfaceClassdbUnregisterExtensionClass unregister_class;
static GDExtensionInterfaceClassdbRegisterExtensionClassMethod register_method;
static GDExtensionPtrDestructor string_free;
static GDExtensionVariantFromTypeConstructorFunc variant_from_string;
static GDExtensionTypeFromVariantConstructorFunc string_from_variant;

static text_t class_name, parent_name, method_name, argument_names[2], empty_name, empty_string;

static GDExtensionObjectPtr create(void *userdata) {
	(void)userdata;
	GDExtensionObjectPtr object = construct(&parent_name);
	set_instance(object, &class_name, playsync_new());
	return object;
}

static void destroy(void *userdata, GDExtensionClassInstancePtr instance) {
	(void)userdata;
	playsync_free(instance);
}

static char *read(const text_t *s) {
	GDExtensionInt n = string_read(s, NULL, 0);
	char *out = malloc((size_t)n + 1);
	if (!out) return NULL;
	string_read(s, out, n);
	out[n] = 0;
	return out;
}

static void run(void *userdata, GDExtensionClassInstancePtr instance, const GDExtensionConstTypePtr *args, GDExtensionTypePtr r_ret) {
	(void)userdata;
	char *function = read(args[0]), *argument = read(args[1]);
	const char *result = instance && function && argument ? playsync_call(instance, function, argument) : "!could not start";
	string_free(r_ret);
	string_new(r_ret, result);
	free(function);
	free(argument);
}

static void run_variant(void *userdata, GDExtensionClassInstancePtr instance, const GDExtensionConstVariantPtr *args, GDExtensionInt count, GDExtensionVariantPtr r_return, GDExtensionCallError *r_error) {
	if (count != 2) {
		r_error->error = count < 2 ? GDEXTENSION_CALL_ERROR_TOO_FEW_ARGUMENTS : GDEXTENSION_CALL_ERROR_TOO_MANY_ARGUMENTS;
		r_error->expected = 2;
		return;
	}
	text_t a[2], out;
	string_from_variant(&a[0], (GDExtensionVariantPtr)args[0]);
	string_from_variant(&a[1], (GDExtensionVariantPtr)args[1]);
	string_new(&out, "");
	const GDExtensionConstTypePtr list[2] = { &a[0], &a[1] };
	run(userdata, instance, list, &out);
	variant_from_string(r_return, &out);
	string_free(&a[0]);
	string_free(&a[1]);
	string_free(&out);
	r_error->error = GDEXTENSION_CALL_OK;
}

static GDExtensionPropertyInfo a_string(text_t *name) {
	GDExtensionPropertyInfo p = { GDEXTENSION_VARIANT_TYPE_STRING, name, &empty_name, 0, &empty_string, 6 };
	return p;
}

static void start(void *userdata, GDExtensionInitializationLevel level) {
	(void)userdata;
	if (level != GDEXTENSION_INITIALIZATION_SCENE) return;
	name_new(&class_name, "PlaysyncCore", 0);
	name_new(&parent_name, "RefCounted", 0);
	name_new(&method_name, "run", 0);
	name_new(&argument_names[0], "function", 0);
	name_new(&argument_names[1], "argument", 0);
	name_new(&empty_name, "", 0);
	string_new(&empty_string, "");

	GDExtensionClassCreationInfo2 info = { 0 };
	info.is_exposed = 1;
	info.create_instance_func = create;
	info.free_instance_func = destroy;
	register_class(library, &class_name, &parent_name, &info);

	GDExtensionPropertyInfo result = a_string(&empty_name);
	GDExtensionPropertyInfo arguments[2] = { a_string(&argument_names[0]), a_string(&argument_names[1]) };
	GDExtensionClassMethodArgumentMetadata plain[2] = { GDEXTENSION_METHOD_ARGUMENT_METADATA_NONE, GDEXTENSION_METHOD_ARGUMENT_METADATA_NONE };
	GDExtensionClassMethodInfo method = { 0 };
	method.name = &method_name;
	method.call_func = run_variant;
	method.ptrcall_func = run;
	method.method_flags = GDEXTENSION_METHOD_FLAGS_DEFAULT;
	method.has_return_value = 1;
	method.return_value_info = &result;
	method.argument_count = 2;
	method.arguments_info = arguments;
	method.arguments_metadata = plain;
	register_method(library, &class_name, &method);
}

static void stop(void *userdata, GDExtensionInitializationLevel level) {
	(void)userdata;
	if (level == GDEXTENSION_INITIALIZATION_SCENE) unregister_class(library, &class_name);
}

PLAYSYNC_API GDExtensionBool playsync_godot_init(GDExtensionInterfaceGetProcAddress get, GDExtensionClassLibraryPtr lib, GDExtensionInitialization *init) {
	library = lib;
	string_new = (GDExtensionInterfaceStringNewWithUtf8Chars)get("string_new_with_utf8_chars");
	string_read = (GDExtensionInterfaceStringToUtf8Chars)get("string_to_utf8_chars");
	name_new = (GDExtensionInterfaceStringNameNewWithLatin1Chars)get("string_name_new_with_latin1_chars");
	construct = (GDExtensionInterfaceClassdbConstructObject)get("classdb_construct_object");
	set_instance = (GDExtensionInterfaceObjectSetInstance)get("object_set_instance");
	register_class = (GDExtensionInterfaceClassdbRegisterExtensionClass2)get("classdb_register_extension_class2");
	unregister_class = (GDExtensionInterfaceClassdbUnregisterExtensionClass)get("classdb_unregister_extension_class");
	register_method = (GDExtensionInterfaceClassdbRegisterExtensionClassMethod)get("classdb_register_extension_class_method");
	if (!string_new || !string_read || !name_new || !construct || !set_instance || !register_class || !unregister_class || !register_method) return 0;
	string_free = ((GDExtensionInterfaceVariantGetPtrDestructor)get("variant_get_ptr_destructor"))(GDEXTENSION_VARIANT_TYPE_STRING);
	variant_from_string = ((GDExtensionInterfaceGetVariantFromTypeConstructor)get("get_variant_from_type_constructor"))(GDEXTENSION_VARIANT_TYPE_STRING);
	string_from_variant = ((GDExtensionInterfaceGetVariantToTypeConstructor)get("get_variant_to_type_constructor"))(GDEXTENSION_VARIANT_TYPE_STRING);
	init->minimum_initialization_level = GDEXTENSION_INITIALIZATION_SCENE;
	init->initialize = start;
	init->deinitialize = stop;
	return 1;
}
