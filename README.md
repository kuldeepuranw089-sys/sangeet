# संगीत — अपना म्यूज़िक प्लेयर

कम डेटा में गाने सुनने का हल्का PWA. एक बार खोलो, फिर बिना इंटरनेट चलाओ.

- गाने 64 kbps mono MP3 में — 4 मिनट का गाना ~1.5 MB
- पूरा ऑफलाइन: service worker ऐप + गाने फ़ोन में सेव कर लेता है
- अपने गाने जोड़ो: "जोड़ें" टैब → फ़ाइल चुनें (IndexedDB में सेव, कहीं अपलोड नहीं होता)
- प्लेलिस्ट, खोज, रीपीट, शफ़ल, बैकग्राउंड प्ले (MediaSession)
- फ़ोन में: Chrome → ⋮ → "Add to Home screen"

फ़ाइलें: `index.html`, `styles.css`, `app.js`, `sw.js`, `manifest.webmanifest`, `icons/`, `songs/` (गाने + `songs.json`).

गाने: Kuldeep Uranw — Aag Lagi Hai, Dil Da Volume, Toot Ke Bhi, Akela Hu Main.
