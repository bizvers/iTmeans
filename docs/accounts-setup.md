# खाते चालू करना (एक बार का सेटअप)

कोड तैयार है (पाठक के खाते: `site/src/lib/account.ts`, एडमिन पन्ना: `site/src/pages/[lang]/admin/`)। नीचे वे सेवाएँ हैं जो **यूज़र के अपने खाते** से बनती हैं। जब तक ये न हों, साइट पर कोई sign-in नहीं दिखता और बाक़ी सब वैसे ही चलता है।

## क. पाठक के खाते: Firebase (मुफ़्त Spark प्लान) — ✅ हो चुका
23 नवं 2026 से प्रोजेक्ट `itmeans-63c55` (BiZVERS वाले Google खाते में; पुराना `itmeans-b5f02` दूसरे खाते में था, छोड़ दिया): login (Google, ईमेल), मंज़ूर डोमेन `itmeans.org`, Firestore (`(default)`, asia-south1 Mumbai), नियम और वेब-ऐप `itmeans-web` बन चुके; Analytics प्रोजेक्ट में चालू, पर साइट के कोड में अभी नहीं जोड़ा। चार सार्वजनिक मान `.github/workflows/cloudflare.yml` में हैं। नीचे के कदम सिर्फ़ संदर्भ के लिए, या नया प्रोजेक्ट बनाना हो तो।

1. https://console.firebase.google.com → **Add project** → नाम `itmeans` (Google Analytics बंद रखें)।
2. **Build → Authentication → Get started** → *Sign-in method* में **Google** और **Email/Password** चालू करें।
3. उसी जगह **Settings → Authorized domains** में `itmeans.org` जोड़ें।
4. **Build → Firestore Database → Create database** → *Production mode*, जगह `asia-south1 (Mumbai)`।
5. Firestore के **Rules** टैब में `firestore.rules` (इस भंडार की जड़ में) की पूरी सामग्री चिपकाकर **Publish** करें।
6. **Project settings (गियर) → Your apps → Web (`</>`)** → ऐप का नाम `itmeans-web` → दिखने वाले `firebaseConfig` से ये चार मान लें: `apiKey`, `authDomain`, `projectId`, `appId`। (ये मान सार्वजनिक होने के लिए ही बने हैं, गुप्त नहीं।)
7. ये चार मान `.github/workflows/cloudflare.yml` के `PUBLIC_FIREBASE_*` में, और प्रोजेक्ट ID `scripts/sync-admin-settings.mjs` में लिखें।
8. main में merge होते ही **cloudflare** workflow साइट छापता है। इसके बाद साइट के ऊपर "साइन इन" दिखेगा।

ग़लती की रिपोर्टें Firebase कंसोल के Firestore में `reports` में दिखती हैं (नाम, ईमेल, शब्द, संदेश)। पाठक का खाता हटाना हो तो Authentication → Users में उसे हटाएँ, और Firestore में `users/<uid>`।

## ख. एडमिन पन्ना (साइट का अपना, वही Firebase login)
कोई Cloudflare या GitHub token नहीं चाहिए। एडमिन पन्ना `https://itmeans.org/hi/admin/` है (साइन इन करने पर ऊपर "एडमिन" का लिंक भी दिखता है, अगर खाता एडमिन हो)।
- **एडमिन कौन:** जिस खाते के लिए Firestore में `admins/<उसका-uid>` नाम का दस्तावेज़ है। पहला एडमिन आपका खाता है: आप साइट पर पहली बार Google से साइन इन कीजिए, फिर वह दस्तावेज़ Firebase कंसोल में बन जाएगा (मैं Chrome से बना दूँगा)। नया एडमिन जोड़ना = उसके uid का वैसा ही दस्तावेज़।
- **क्या कर सकता है:** रोज़ की सीमा, "सब रोको", ठहराव की प्रतिशत और अंक-सीमाएँ, क्षेत्र/भाषा चालू-बंद, चक्र का ठहराव हटाना, और पाठकों की भेजी ग़लतियाँ देखकर "सुलझा दिया" करना।
- **कैसे लागू होता है:** सेव करने पर सेटिंग Firestore (`config/settings`) में जाती है; हर घंटे चक्र से पहले `scripts/sync-admin-settings.mjs` उसे `content/settings/settings.json`, `taxonomy.json`, `pause.json` में उतार देता है।
- **सुरक्षा:** `firestore.rules` में `config` सबको पढ़ने योग्य है (उसमें कोई गुप्त बात नहीं), लिखना सिर्फ़ एडमिन; ग़लतियों की रिपोर्ट सिर्फ़ एडमिन पढ़ सकता है।
## ग. "योगदान करें" पेज (10 दिसं 2026)
पेज `https://itmeans.org/hi/contribute/` है। पाठक के AI का लिखा हर शब्द Firestore के `contributions` में रुकता है। हर घंटे `scripts/pull-contributions.mjs` उसे `content/prewritten/*__contrib.json` में लाता है और Firestore से हटा देता है; वहाँ से `prewritten.mjs` उसकी जाँच करता है। चालू करने के दो कदम (सिर्फ़ एक बार):
1. Firestore के **Rules** टैब में नई `firestore.rules` चिपकाकर **Publish** करें। इसके बिना पेज कुछ भेज नहीं पाता।
2. **Project settings → Service accounts → Generate new private key** से एक JSON फ़ाइल मिलेगी। उसकी पूरी सामग्री GitHub पर **Settings → Secrets and variables → Actions → New repository secret** में नाम `FIREBASE_SERVICE_ACCOUNT` से डालें, फिर अपने कंप्यूटर से वह फ़ाइल हटा दें। यह चाबी कहीं और नहीं लिखी जाती। इसके बिना चक्र बस यह नोट लिखता है: "not pulled"।
3. **"पेज बंद होने पर भी चलता रहे" के लिए:** ताला खोलने वाली निजी चाबी GitHub secret `CONTRIB_PRIVATE_KEY` में डालें (पूरी सामग्री, `-----BEGIN PRIVATE KEY-----` से `-----END PRIVATE KEY-----` तक)। यह Claude ने एक बार बनाई थी और भंडार में नहीं है; इसकी सार्वजनिक जोड़ी `config/contrib-public-key.txt` है। निजी चाबी खो जाए तो दोनों नई बनानी होंगी, और पहले रखी सारी चाबियाँ योगदानकर्ताओं को दोबारा डालनी होंगी।

सीमाएँ: हर खाता रोज़ 100 (Firestore नियम भी और चक्र भी गिनता है), कुल रोज़ 1,000; ज़्यादा आए तो अगले दिन। बदलना हो तो `settings.json` में `contribute.per_user_daily` / `contribute.total_daily`। योगदानकर्ता की पहचान शब्द-फ़ाइल में सिर्फ़ `contrib-<12 अक्षर का hash>` से दर्ज होती है, नाम या ईमेल नहीं। फ़ेल हुआ योगदान छोड़ दिया जाता है, उसे दोबारा नहीं लिखा जाता।

## घ. जाँच
- ऊपर "साइन इन" → खाता बनाएँ → किसी शब्द पर "पढ़ लिया" → "मेरा पन्ना" पर गिनती बढ़ी दिखे।
- एडमिन पन्ने पर login करके कोई सेटिंग बदलकर सेव करें।
