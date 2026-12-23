// Just enough of Unity's names for the component and the example to compile
// without Unity. This checks the code, not how it behaves in a scene.
using System;

namespace UnityEngine
{
    public class Object { public static void Destroy(Object o) { } public static T Instantiate<T>(T o, Transform parent) where T : Object => o; }
    public class GameObject : Object
    {
        public GameObject(string name) { }
        public Transform transform => null;
        public string name { get; set; }
        public void SetActive(bool on) { }
        public T AddComponent<T>() where T : Component => null;
        public T GetComponent<T>() => default;
        public static GameObject CreatePrimitive(PrimitiveType type) => null;
    }
    public enum PrimitiveType { Sphere, Capsule, Cylinder, Cube }
    public class Component : Object { public Transform transform => null; public T GetComponent<T>() => default; }
    public class Transform : Component { public Vector3 position { get; set; } public Vector3 localScale { get; set; } public Quaternion rotation { get; set; } }
    public class Behaviour : Component { }
    public class MonoBehaviour : Behaviour { }
    public class Renderer : Component { public Material material { get; set; } }
    public class BoxCollider : Component { }
    public class SphereCollider : Component { }
    public class MeshFilter : Component { }
    public class MeshRenderer : Renderer { }
    public class Shader : Object { public static Shader Find(string name) => null; }
    public class Material : Object { public Material(Shader shader) { } public Color color { get; set; } }
    public class Camera : Behaviour { public static Camera main => null; public bool orthographic { get; set; } public float orthographicSize { get; set; } }
    public struct Quaternion { public static Quaternion Euler(float x, float y, float z) => default; }
    public struct Color { public static Color yellow => default; public static Color HSVToRGB(float h, float s, float v) => default; }
    public struct Vector2 { public float x, y; public Vector2(float x, float y) { this.x = x; this.y = y; } }
    public struct Vector3 { public float x, y, z; public Vector3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; } public static Vector3 one => default; public static Vector3 operator *(Vector3 a, float b) => a; }
    public struct Rect { public Rect(float x, float y, float width, float height) { } }
    public static class Time { public static float unscaledDeltaTime => 0; }
    public static class Input { public static float GetAxisRaw(string axis) => 0; }
    public static class GUI { public static void Label(Rect where, string text) { } public static bool Button(Rect where, string text) => false; }
    public static class GUIUtility { public static string systemCopyBuffer { get; set; } }
    public static class Debug { public static void LogWarning(object message, Object context) { } }
    [AttributeUsage(AttributeTargets.All)] public class TooltipAttribute : Attribute { public TooltipAttribute(string text) { } }
    public class DefaultExecutionOrder : Attribute { public DefaultExecutionOrder(int order) { } }
    public class AddComponentMenu : Attribute { public AddComponentMenu(string name) { } }
    public class RequireComponent : Attribute { public RequireComponent(Type type) { } }
}
