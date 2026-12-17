// Pinyin, loaded only when it's turned on.
let lib = null;
let loading = null;

export function loadPinyin() {
  loading ??= import("https://cdn.jsdelivr.net/npm/pinyin-pro@3.26.0/+esm")
    .then((m) => (lib = m))
    .catch(() => {
      loading = null;
    });
  return loading;
}

export function pinyinOf(text) {
  if (!lib) return "";
  return lib.pinyin(text, { toneType: "symbol", nonZh: "consecutive", separator: " " }).replace(/\s+([,.!?;:，。！？；：])/g, "$1");
}
