// עוטף את ה-worker של Tesseract: אם קובץ .traineddata.gz לא נמצא (אירוח שאינו מגיש .gz), נטען אותו בשם .txt.
const _fetch = self.fetch.bind(self);
self.fetch = async (u, o) => {
  const s = String((u && u.url) || u);
  try { const r = await _fetch(u, o); if (r.ok || !/\.traineddata\.gz/.test(s)) return r; } catch (e) { if (!/\.traineddata\.gz/.test(s)) throw e; }
  return _fetch(s.replace(/\.traineddata\.gz/, '.traineddata.txt'), o);
};
importScripts('worker.min.js');
