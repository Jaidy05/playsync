// The way from C# to the browser. What it calls is in Browser.cs.
mergeInto(LibraryManager.library, {
  PlaysyncSetup: function (code) {
    (0, eval)(UTF8ToString(code));
  },
  PlaysyncCall: function (name, text) {
    var result = window.playsyncWeb(UTF8ToString(name), UTF8ToString(text));
    var size = lengthBytesUTF8(result) + 1;
    var at = _malloc(size);
    stringToUTF8(result, at, size);
    return at; // Unity frees it
  }
});
