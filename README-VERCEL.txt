PROJECT GENESIS STORE - VERCEL DEPLOY (ZIP)
===========================================

Is ZIP mein hai:
- index.html        (store ki main file, root mein)
- assets/           (verified WebP product photos, placeholder, and photo mapping)
- vercel.json       (Vercel settings)

VERCEL PAR LAGANE KE STEPS:
1. Is ZIP ko unzip karein.
2. GitHub par apni repo kholein.
3. index.html, assets folder aur vercel.json ko repo ke ROOT mein upload karein.
   Dhyaan: folder ke andar folder na banayein. index.html seedha root mein hona chahiye,
   warna Vercel ko website nahi milegi.
4. Vercel kholein > Add New > Project > apni GitHub repo Import karein.
5. Settings ye rakhein:
   - Framework Preset: Other
   - Root Directory: ./  (default)
   - Build Command: khaali / None
   - Output Directory: khaali / . (default)
6. Deploy dabayein. Kuch seconds mein aap ko link milega, jaisay:
   https://aapka-store.vercel.app

NOTE:
- Ye demo store hai. Prices demo hain, asal payment nahi hoti.
- WhatsApp number aur JazzCash/Easypaisa/Raast details asal data se set hongi.
- Jab store update ho, nayi ZIP ki files repo mein dobara upload kar dein,
  Vercel khud naya version deploy kar dega.
