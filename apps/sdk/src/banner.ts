/**
 * Banner settings: rules by region, languages and design. Published per website in ConsentOS and
 * delivered inside the one-line snippet. Everything here runs in the visitor's browser.
 *
 * Region: window.ConsentOSRegion (set by the site, e.g. from its CDN's country header) wins; otherwise
 * the browser's time zone gives an approximate region. Unknown regions use the "OTHER" rule, which
 * defaults to opt-in (the safe choice).
 */
export type Region = "IN" | "EU" | "UK" | "US-CA" | "US" | "OTHER";
export type Mode = "OPT_IN" | "OPT_OUT" | "NOTICE";
export type Category = "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING";
export interface RegionRule { mode: Mode; showReject: boolean; honorGpc: boolean; language?: string }
export interface BannerDesign {
  layout: "bar" | "box" | "modal";
  background: string; text: string; accent: string; accentText: string; border: string;
  radius: number; font: "system" | "inherit";
}
export type TextKey = "title" | "body" | "reconsent" | "accept" | "reject" | "customize" | "save" | "preferences" | "privacy"
  | "optOutBody" | "doNotSell" | "noticeBody" | "ok" | "language";
export type Texts = Record<TextKey, string>;
export interface BannerSettings {
  design?: Partial<BannerDesign>;
  languages?: string[];               // enabled languages, first = fallback
  texts?: Record<string, Partial<Texts>>; // the site's own wording per language (empty = built-in)
  rules?: Partial<Record<Region, Partial<RegionRule>>>;
  /** A/B test of the banner's look and wording. Rules by region are never part of a test. */
  ab?: AbTest;
}
export interface AbTest {
  enabled: boolean;
  /** Changes whenever a test is (re)started, so visitors are assigned afresh. */
  id: string;
  /** Share of visitors who see version B, in percent. */
  split: number;
  b?: { design?: Partial<BannerDesign>; texts?: Record<string, Partial<Texts>> };
}

/** Picks A or B once per test and remembers it in this browser. "A" when no test runs. */
export function pickVariant(settings?: BannerSettings): { variant: "A" | "B"; test: string } {
  const ab = settings?.ab;
  if (!ab || !ab.enabled || !ab.id) return { variant: "A", test: "" };
  const key = "consentos:ab";
  try {
    const saved = localStorage.getItem(key);
    if (saved && saved.startsWith(`${ab.id}:`)) return { variant: saved.endsWith(":B") ? "B" : "A", test: ab.id };
  } catch { /* storage blocked: pick for this page only */ }
  const share = Math.max(0, Math.min(100, Number(ab.split) || 0));
  const bytes = new Uint8Array(2);
  crypto.getRandomValues(bytes);
  const variant = ((bytes[0]! << 8) | bytes[1]!) % 10000 < share * 100 ? "B" : "A";
  try { localStorage.setItem(key, `${ab.id}:${variant}`); } catch { /* not remembered */ }
  return { variant, test: ab.id };
}
/** Settings as seen by a visitor in version B: B's design and wording on top of A's. */
export function withVariant(settings: BannerSettings | undefined, variant: "A" | "B"): BannerSettings | undefined {
  const b = settings?.ab?.b;
  if (variant !== "B" || !settings || !b) return settings;
  const texts: Record<string, Partial<Texts>> = { ...(settings.texts ?? {}) };
  for (const [lang, t] of Object.entries(b.texts ?? {})) texts[lang] = { ...(texts[lang] ?? {}), ...t };
  return { ...settings, design: { ...(settings.design ?? {}), ...(b.design ?? {}) }, texts };
}

export const REGIONS: Region[] = ["IN", "EU", "UK", "US-CA", "US", "OTHER"];
export const DEFAULT_DESIGN: BannerDesign = {
  layout: "box", background: "#101827", text: "#ffffff", accent: "#2563eb", accentText: "#ffffff", border: "#334155", radius: 16, font: "system",
};
export const DEFAULT_RULES: Record<Region, RegionRule> = {
  IN: { mode: "OPT_IN", showReject: true, honorGpc: true },
  EU: { mode: "OPT_IN", showReject: true, honorGpc: true },
  UK: { mode: "OPT_IN", showReject: true, honorGpc: true },
  // Opt-out is allowed in the US but is a deliberate choice: the default asks first everywhere (the behaviour before rules existed).
  "US-CA": { mode: "OPT_IN", showReject: true, honorGpc: true },
  US: { mode: "OPT_IN", showReject: true, honorGpc: true },
  OTHER: { mode: "OPT_IN", showReject: true, honorGpc: true },
};

/** Built-in wording. "{site}" is replaced with the website name. Translations should be reviewed before go-live. */
export const BUILTIN_TEXTS: Record<string, Texts> = {
  en: { title: "{site} uses cookies", body: "Necessary cookies keep the site working. With your permission we also use optional cookies for features, analytics and advertising.", reconsent: "Our cookie information has changed since you last chose. Please review your choice.", accept: "Accept all", reject: "Reject all", customize: "Customize", save: "Save preferences", preferences: "Cookie preferences", privacy: "Privacy policy", optOutBody: "We use cookies for features, analytics and advertising. You can opt out of the sale or sharing of your personal information at any time.", doNotSell: "Do not sell or share my personal information", noticeBody: "This site uses cookies to work and to improve your experience.", ok: "OK", language: "Language" },
  hi: { title: "{site} कुकीज़ का उपयोग करता है", body: "आवश्यक कुकीज़ साइट को चलाती हैं। आपकी अनुमति से हम सुविधाओं, विश्लेषण और विज्ञापन के लिए वैकल्पिक कुकीज़ का भी उपयोग करते हैं।", reconsent: "आपकी पिछली पसंद के बाद हमारी कुकी जानकारी बदल गई है। कृपया अपनी पसंद फिर से देखें।", accept: "सभी स्वीकार करें", reject: "सभी अस्वीकार करें", customize: "अनुकूलित करें", save: "पसंद सहेजें", preferences: "कुकी प्राथमिकताएँ", privacy: "गोपनीयता नीति", optOutBody: "हम सुविधाओं, विश्लेषण और विज्ञापन के लिए कुकीज़ का उपयोग करते हैं। आप कभी भी अपनी व्यक्तिगत जानकारी की बिक्री या साझाकरण से बाहर हो सकते हैं।", doNotSell: "मेरी व्यक्तिगत जानकारी न बेचें और न साझा करें", noticeBody: "यह साइट काम करने और आपका अनुभव बेहतर बनाने के लिए कुकीज़ का उपयोग करती है।", ok: "ठीक है", language: "भाषा" },
  bn: { title: "{site} কুকি ব্যবহার করে", body: "প্রয়োজনীয় কুকি সাইটটি চালু রাখে। আপনার অনুমতি নিয়ে আমরা বৈশিষ্ট্য, বিশ্লেষণ ও বিজ্ঞাপনের জন্য ঐচ্ছিক কুকিও ব্যবহার করি।", reconsent: "আপনার শেষ পছন্দের পর আমাদের কুকি তথ্য বদলেছে। অনুগ্রহ করে আপনার পছন্দ আবার দেখুন।", accept: "সব গ্রহণ করুন", reject: "সব প্রত্যাখ্যান করুন", customize: "কাস্টমাইজ করুন", save: "পছন্দ সংরক্ষণ করুন", preferences: "কুকি পছন্দসমূহ", privacy: "গোপনীয়তা নীতি", optOutBody: "আমরা বৈশিষ্ট্য, বিশ্লেষণ ও বিজ্ঞাপনের জন্য কুকি ব্যবহার করি। আপনি যেকোনো সময় আপনার ব্যক্তিগত তথ্য বিক্রি বা শেয়ার করা থেকে বেরিয়ে আসতে পারেন।", doNotSell: "আমার ব্যক্তিগত তথ্য বিক্রি বা শেয়ার করবেন না", noticeBody: "এই সাইটটি কাজ করতে এবং আপনার অভিজ্ঞতা উন্নত করতে কুকি ব্যবহার করে।", ok: "ঠিক আছে", language: "ভাষা" },
  ta: { title: "{site} குக்கீகளைப் பயன்படுத்துகிறது", body: "தேவையான குக்கீகள் தளத்தை இயங்க வைக்கின்றன. உங்கள் அனுமதியுடன் அம்சங்கள், பகுப்பாய்வு மற்றும் விளம்பரத்திற்காக விருப்ப குக்கீகளையும் பயன்படுத்துகிறோம்.", reconsent: "நீங்கள் கடைசியாகத் தேர்ந்தெடுத்த பிறகு எங்கள் குக்கீ தகவல் மாறியுள்ளது. உங்கள் தேர்வை மீண்டும் பார்க்கவும்.", accept: "அனைத்தையும் ஏற்கவும்", reject: "அனைத்தையும் நிராகரிக்கவும்", customize: "தனிப்பயனாக்கவும்", save: "விருப்பங்களைச் சேமிக்கவும்", preferences: "குக்கீ விருப்பங்கள்", privacy: "தனியுரிமைக் கொள்கை", optOutBody: "அம்சங்கள், பகுப்பாய்வு மற்றும் விளம்பரத்திற்காக குக்கீகளைப் பயன்படுத்துகிறோம். உங்கள் தனிப்பட்ட தகவலை விற்பதிலிருந்து அல்லது பகிர்வதிலிருந்து எப்போது வேண்டுமானாலும் விலகலாம்.", doNotSell: "எனது தனிப்பட்ட தகவலை விற்கவோ பகிரவோ வேண்டாம்", noticeBody: "இந்தத் தளம் இயங்கவும் உங்கள் அனுபவத்தை மேம்படுத்தவும் குக்கீகளைப் பயன்படுத்துகிறது.", ok: "சரி", language: "மொழி" },
  te: { title: "{site} కుకీలను ఉపయోగిస్తుంది", body: "అవసరమైన కుకీలు సైట్‌ను పనిచేసేలా ఉంచుతాయి. మీ అనుమతితో ఫీచర్లు, విశ్లేషణ మరియు ప్రకటనల కోసం ఐచ్ఛిక కుకీలను కూడా ఉపయోగిస్తాము.", reconsent: "మీరు చివరిసారి ఎంచుకున్న తర్వాత మా కుకీ సమాచారం మారింది. దయచేసి మీ ఎంపికను మళ్లీ చూడండి.", accept: "అన్నీ అంగీకరించండి", reject: "అన్నీ తిరస్కరించండి", customize: "అనుకూలీకరించండి", save: "ప్రాధాన్యతలను సేవ్ చేయండి", preferences: "కుకీ ప్రాధాన్యతలు", privacy: "గోప్యతా విధానం", optOutBody: "ఫీచర్లు, విశ్లేషణ మరియు ప్రకటనల కోసం మేము కుకీలను ఉపయోగిస్తాము. మీ వ్యక్తిగత సమాచారాన్ని అమ్మడం లేదా పంచుకోవడం నుండి మీరు ఎప్పుడైనా వైదొలగవచ్చు.", doNotSell: "నా వ్యక్తిగత సమాచారాన్ని అమ్మవద్దు లేదా పంచుకోవద్దు", noticeBody: "ఈ సైట్ పనిచేయడానికి మరియు మీ అనుభవాన్ని మెరుగుపరచడానికి కుకీలను ఉపయోగిస్తుంది.", ok: "సరే", language: "భాష" },
  mr: { title: "{site} कुकीज वापरते", body: "आवश्यक कुकीज साइट चालू ठेवतात. तुमच्या परवानगीने आम्ही वैशिष्ट्ये, विश्लेषण आणि जाहिरातींसाठी पर्यायी कुकीजही वापरतो.", reconsent: "तुमच्या मागील निवडीनंतर आमची कुकी माहिती बदलली आहे. कृपया तुमची निवड पुन्हा पाहा.", accept: "सर्व स्वीकारा", reject: "सर्व नाकारा", customize: "सानुकूलित करा", save: "प्राधान्ये जतन करा", preferences: "कुकी प्राधान्ये", privacy: "गोपनीयता धोरण", optOutBody: "आम्ही वैशिष्ट्ये, विश्लेषण आणि जाहिरातींसाठी कुकीज वापरतो. तुम्ही कधीही तुमच्या वैयक्तिक माहितीच्या विक्री किंवा शेअरिंगमधून बाहेर पडू शकता.", doNotSell: "माझी वैयक्तिक माहिती विकू किंवा शेअर करू नका", noticeBody: "ही साइट चालण्यासाठी आणि तुमचा अनुभव सुधारण्यासाठी कुकीज वापरते.", ok: "ठीक आहे", language: "भाषा" },
  gu: { title: "{site} કૂકીઝનો ઉપયોગ કરે છે", body: "જરૂરી કૂકીઝ સાઇટને ચાલુ રાખે છે. તમારી પરવાનગીથી અમે સુવિધાઓ, વિશ્લેષણ અને જાહેરાત માટે વૈકલ્પિક કૂકીઝનો પણ ઉપયોગ કરીએ છીએ.", reconsent: "તમારી છેલ્લી પસંદગી પછી અમારી કૂકી માહિતી બદલાઈ છે. કૃપા કરીને તમારી પસંદગી ફરી જુઓ.", accept: "બધું સ્વીકારો", reject: "બધું નકારો", customize: "કસ્ટમાઇઝ કરો", save: "પસંદગીઓ સાચવો", preferences: "કૂકી પસંદગીઓ", privacy: "ગોપનીયતા નીતિ", optOutBody: "અમે સુવિધાઓ, વિશ્લેષણ અને જાહેરાત માટે કૂકીઝનો ઉપયોગ કરીએ છીએ. તમે ગમે ત્યારે તમારી વ્યક્તિગત માહિતીના વેચાણ કે શેરિંગમાંથી બહાર નીકળી શકો છો.", doNotSell: "મારી વ્યક્તિગત માહિતી વેચશો કે શેર કરશો નહીં", noticeBody: "આ સાઇટ કામ કરવા અને તમારો અનુભવ સુધારવા માટે કૂકીઝનો ઉપયોગ કરે છે.", ok: "બરાબર", language: "ભાષા" },
  kn: { title: "{site} ಕುಕೀಗಳನ್ನು ಬಳಸುತ್ತದೆ", body: "ಅಗತ್ಯ ಕುಕೀಗಳು ಸೈಟ್ ಕಾರ್ಯನಿರ್ವಹಿಸುವಂತೆ ಮಾಡುತ್ತವೆ. ನಿಮ್ಮ ಅನುಮತಿಯೊಂದಿಗೆ ವೈಶಿಷ್ಟ್ಯಗಳು, ವಿಶ್ಲೇಷಣೆ ಮತ್ತು ಜಾಹೀರಾತಿಗಾಗಿ ಐಚ್ಛಿಕ ಕುಕೀಗಳನ್ನೂ ಬಳಸುತ್ತೇವೆ.", reconsent: "ನೀವು ಕೊನೆಯ ಬಾರಿ ಆಯ್ಕೆ ಮಾಡಿದ ನಂತರ ನಮ್ಮ ಕುಕೀ ಮಾಹಿತಿ ಬದಲಾಗಿದೆ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಆಯ್ಕೆಯನ್ನು ಮತ್ತೆ ನೋಡಿ.", accept: "ಎಲ್ಲವನ್ನೂ ಸ್ವೀಕರಿಸಿ", reject: "ಎಲ್ಲವನ್ನೂ ತಿರಸ್ಕರಿಸಿ", customize: "ಕಸ್ಟಮೈಸ್ ಮಾಡಿ", save: "ಆದ್ಯತೆಗಳನ್ನು ಉಳಿಸಿ", preferences: "ಕುಕೀ ಆದ್ಯತೆಗಳು", privacy: "ಗೌಪ್ಯತಾ ನೀತಿ", optOutBody: "ವೈಶಿಷ್ಟ್ಯಗಳು, ವಿಶ್ಲೇಷಣೆ ಮತ್ತು ಜಾಹೀರಾತಿಗಾಗಿ ನಾವು ಕುಕೀಗಳನ್ನು ಬಳಸುತ್ತೇವೆ. ನಿಮ್ಮ ವೈಯಕ್ತಿಕ ಮಾಹಿತಿಯ ಮಾರಾಟ ಅಥವಾ ಹಂಚಿಕೆಯಿಂದ ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಹೊರಗುಳಿಯಬಹುದು.", doNotSell: "ನನ್ನ ವೈಯಕ್ತಿಕ ಮಾಹಿತಿಯನ್ನು ಮಾರಾಟ ಮಾಡಬೇಡಿ ಅಥವಾ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ", noticeBody: "ಈ ಸೈಟ್ ಕಾರ್ಯನಿರ್ವಹಿಸಲು ಮತ್ತು ನಿಮ್ಮ ಅನುಭವವನ್ನು ಸುಧಾರಿಸಲು ಕುಕೀಗಳನ್ನು ಬಳಸುತ್ತದೆ.", ok: "ಸರಿ", language: "ಭಾಷೆ" },
  ml: { title: "{site} കുക്കികൾ ഉപയോഗിക്കുന്നു", body: "ആവശ്യമായ കുക്കികൾ സൈറ്റ് പ്രവർത്തിക്കാൻ സഹായിക്കുന്നു. നിങ്ങളുടെ അനുമതിയോടെ ഫീച്ചറുകൾ, വിശകലനം, പരസ്യം എന്നിവയ്ക്കായി ഓപ്ഷണൽ കുക്കികളും ഞങ്ങൾ ഉപയോഗിക്കുന്നു.", reconsent: "നിങ്ങൾ അവസാനം തിരഞ്ഞെടുത്തതിനുശേഷം ഞങ്ങളുടെ കുക്കി വിവരങ്ങൾ മാറി. ദയവായി നിങ്ങളുടെ തിരഞ്ഞെടുപ്പ് വീണ്ടും പരിശോധിക്കുക.", accept: "എല്ലാം സ്വീകരിക്കുക", reject: "എല്ലാം നിരസിക്കുക", customize: "ഇഷ്ടാനുസൃതമാക്കുക", save: "മുൻഗണനകൾ സംരക്ഷിക്കുക", preferences: "കുക്കി മുൻഗണനകൾ", privacy: "സ്വകാര്യതാ നയം", optOutBody: "ഫീച്ചറുകൾ, വിശകലനം, പരസ്യം എന്നിവയ്ക്കായി ഞങ്ങൾ കുക്കികൾ ഉപയോഗിക്കുന്നു. നിങ്ങളുടെ വ്യക്തിഗത വിവരങ്ങൾ വിൽക്കുന്നതിൽ നിന്നോ പങ്കിടുന്നതിൽ നിന്നോ എപ്പോൾ വേണമെങ്കിലും ഒഴിവാകാം.", doNotSell: "എന്റെ വ്യക്തിഗത വിവരങ്ങൾ വിൽക്കുകയോ പങ്കിടുകയോ ചെയ്യരുത്", noticeBody: "ഈ സൈറ്റ് പ്രവർത്തിക്കാനും നിങ്ങളുടെ അനുഭവം മെച്ചപ്പെടുത്താനും കുക്കികൾ ഉപയോഗിക്കുന്നു.", ok: "ശരി", language: "ഭാഷ" },
  fr: { title: "{site} utilise des cookies", body: "Les cookies nécessaires font fonctionner le site. Avec votre accord, nous utilisons aussi des cookies facultatifs pour des fonctionnalités, des statistiques et la publicité.", reconsent: "Nos informations sur les cookies ont changé depuis votre dernier choix. Merci de le vérifier.", accept: "Tout accepter", reject: "Tout refuser", customize: "Personnaliser", save: "Enregistrer mes choix", preferences: "Préférences de cookies", privacy: "Politique de confidentialité", optOutBody: "Nous utilisons des cookies pour des fonctionnalités, des statistiques et la publicité. Vous pouvez à tout moment refuser la vente ou le partage de vos données personnelles.", doNotSell: "Ne pas vendre ni partager mes données personnelles", noticeBody: "Ce site utilise des cookies pour fonctionner et améliorer votre expérience.", ok: "OK", language: "Langue" },
  de: { title: "{site} verwendet Cookies", body: "Notwendige Cookies halten die Website am Laufen. Mit Ihrer Einwilligung verwenden wir auch optionale Cookies für Funktionen, Statistik und Werbung.", reconsent: "Unsere Cookie-Informationen haben sich seit Ihrer letzten Auswahl geändert. Bitte prüfen Sie Ihre Auswahl.", accept: "Alle akzeptieren", reject: "Alle ablehnen", customize: "Anpassen", save: "Auswahl speichern", preferences: "Cookie-Einstellungen", privacy: "Datenschutzerklärung", optOutBody: "Wir verwenden Cookies für Funktionen, Statistik und Werbung. Sie können dem Verkauf oder der Weitergabe Ihrer personenbezogenen Daten jederzeit widersprechen.", doNotSell: "Meine personenbezogenen Daten nicht verkaufen oder weitergeben", noticeBody: "Diese Website verwendet Cookies, um zu funktionieren und Ihr Erlebnis zu verbessern.", ok: "OK", language: "Sprache" },
  es: { title: "{site} utiliza cookies", body: "Las cookies necesarias hacen que el sitio funcione. Con tu permiso también usamos cookies opcionales para funciones, estadísticas y publicidad.", reconsent: "Nuestra información sobre cookies ha cambiado desde tu última elección. Revísala, por favor.", accept: "Aceptar todo", reject: "Rechazar todo", customize: "Personalizar", save: "Guardar preferencias", preferences: "Preferencias de cookies", privacy: "Política de privacidad", optOutBody: "Usamos cookies para funciones, estadísticas y publicidad. Puedes oponerte en cualquier momento a la venta o cesión de tus datos personales.", doNotSell: "No vender ni compartir mis datos personales", noticeBody: "Este sitio usa cookies para funcionar y mejorar tu experiencia.", ok: "Aceptar", language: "Idioma" },
  it: { title: "{site} utilizza i cookie", body: "I cookie necessari fanno funzionare il sito. Con il tuo consenso usiamo anche cookie facoltativi per funzionalità, statistiche e pubblicità.", reconsent: "Le nostre informazioni sui cookie sono cambiate dalla tua ultima scelta. Controllala, per favore.", accept: "Accetta tutto", reject: "Rifiuta tutto", customize: "Personalizza", save: "Salva preferenze", preferences: "Preferenze sui cookie", privacy: "Informativa sulla privacy", optOutBody: "Usiamo cookie per funzionalità, statistiche e pubblicità. Puoi opporti in qualsiasi momento alla vendita o condivisione dei tuoi dati personali.", doNotSell: "Non vendere né condividere i miei dati personali", noticeBody: "Questo sito usa i cookie per funzionare e migliorare la tua esperienza.", ok: "OK", language: "Lingua" },
  nl: { title: "{site} gebruikt cookies", body: "Noodzakelijke cookies laten de website werken. Met je toestemming gebruiken we ook optionele cookies voor functies, statistieken en advertenties.", reconsent: "Onze cookie-informatie is veranderd sinds je laatste keuze. Bekijk je keuze opnieuw.", accept: "Alles accepteren", reject: "Alles weigeren", customize: "Aanpassen", save: "Voorkeuren opslaan", preferences: "Cookievoorkeuren", privacy: "Privacybeleid", optOutBody: "We gebruiken cookies voor functies, statistieken en advertenties. Je kunt op elk moment bezwaar maken tegen de verkoop of het delen van je persoonsgegevens.", doNotSell: "Mijn persoonsgegevens niet verkopen of delen", noticeBody: "Deze website gebruikt cookies om te werken en je ervaring te verbeteren.", ok: "OK", language: "Taal" },
  pt: { title: "{site} utiliza cookies", body: "Os cookies necessários mantêm o site a funcionar. Com a sua autorização, também usamos cookies opcionais para funcionalidades, estatísticas e publicidade.", reconsent: "As nossas informações sobre cookies mudaram desde a sua última escolha. Reveja-a, por favor.", accept: "Aceitar tudo", reject: "Rejeitar tudo", customize: "Personalizar", save: "Guardar preferências", preferences: "Preferências de cookies", privacy: "Política de privacidade", optOutBody: "Usamos cookies para funcionalidades, estatísticas e publicidade. Pode opor-se a qualquer momento à venda ou partilha dos seus dados pessoais.", doNotSell: "Não vender nem partilhar os meus dados pessoais", noticeBody: "Este site usa cookies para funcionar e melhorar a sua experiência.", ok: "OK", language: "Idioma" },
  pl: { title: "{site} używa plików cookie", body: "Niezbędne pliki cookie zapewniają działanie strony. Za Twoją zgodą używamy też opcjonalnych plików cookie do funkcji, statystyk i reklam.", reconsent: "Nasze informacje o plikach cookie zmieniły się od Twojego ostatniego wyboru. Sprawdź go ponownie.", accept: "Zaakceptuj wszystkie", reject: "Odrzuć wszystkie", customize: "Dostosuj", save: "Zapisz preferencje", preferences: "Preferencje plików cookie", privacy: "Polityka prywatności", optOutBody: "Używamy plików cookie do funkcji, statystyk i reklam. W każdej chwili możesz sprzeciwić się sprzedaży lub udostępnianiu swoich danych osobowych.", doNotSell: "Nie sprzedawaj ani nie udostępniaj moich danych osobowych", noticeBody: "Ta strona używa plików cookie, aby działać i poprawiać Twoje wrażenia.", ok: "OK", language: "Język" },
};
export const LANGUAGE_NAMES: Record<string, string> = {
  en: "English", hi: "हिन्दी", bn: "বাংলা", ta: "தமிழ்", te: "తెలుగు", mr: "मराठी", gu: "ગુજરાતી", kn: "ಕನ್ನಡ", ml: "മലയാളം",
  fr: "Français", de: "Deutsch", es: "Español", it: "Italiano", nl: "Nederlands", pt: "Português", pl: "Polski",
};

const EU_ZONES = /^Europe\/(Amsterdam|Athens|Berlin|Bratislava|Brussels|Bucharest|Budapest|Busingen|Copenhagen|Dublin|Helsinki|Lisbon|Ljubljana|Luxembourg|Madrid|Malta|Mariehamn|Monaco|Oslo|Paris|Prague|Riga|Rome|San_Marino|Sofia|Stockholm|Tallinn|Vaduz|Vatican|Vienna|Vilnius|Warsaw|Zagreb|Zurich)$|^Atlantic\/(Azores|Madeira|Canary|Reykjavik)$|^Asia\/(Nicosia|Famagusta)$/;
/** California's time zone is shared with WA, OR and NV, so "US-CA" from the time zone means "US Pacific". */
export function detectRegion(): Region {
  const forced = (globalThis as { ConsentOSRegion?: string }).ConsentOSRegion;
  if (forced && (REGIONS as string[]).includes(forced)) return forced as Region;
  if (forced) {
    const c = forced.toUpperCase();
    if (c === "IN") return "IN";
    if (c === "GB" || c === "UK") return "UK";
    if (/^(AT|BE|BG|HR|CY|CZ|DK|EE|FI|FR|DE|GR|HU|IE|IT|LV|LT|LU|MT|NL|PL|PT|RO|SK|SI|ES|SE|IS|LI|NO|CH)$/.test(c)) return "EU";
    if (c === "US-CA") return "US-CA";
    if (c === "US" || c.startsWith("US-")) return "US";
    return "OTHER";
  }
  let tz = "";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { /* old browser */ }
  if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return "IN";
  if (tz === "Europe/London" || tz === "Europe/Belfast" || tz === "Europe/Guernsey" || tz === "Europe/Jersey" || tz === "Europe/Isle_of_Man") return "UK";
  if (EU_ZONES.test(tz)) return "EU";
  if (tz === "America/Los_Angeles") return "US-CA";
  if (/^America\/(New_York|Chicago|Denver|Phoenix|Anchorage|Detroit|Boise|Indiana\/|Kentucky\/|North_Dakota\/|Menominee)|^Pacific\/Honolulu$/.test(tz)) return "US";
  return "OTHER";
}

export function ruleFor(settings: BannerSettings | undefined, region: Region): RegionRule {
  return { ...DEFAULT_RULES[region], ...(settings?.rules?.[region] ?? {}) } as RegionRule;
}
export function gpcOn(): boolean {
  return (globalThis as { navigator?: { globalPrivacyControl?: boolean } }).navigator?.globalPrivacyControl === true;
}
/**
 * What runs before the visitor chooses. OPT_IN: nothing optional. OPT_OUT and NOTICE: everything, except
 * advertising (sale/sharing) when the browser sends the GPC signal and the rule honours it.
 */
export function impliedConsent(rule: RegionRule): Record<Category, boolean> | null {
  if (rule.mode === "OPT_IN") return null;
  const ads = !(rule.honorGpc && gpcOn());
  return { FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: ads };
}

export function enabledLanguages(settings?: BannerSettings): string[] {
  const list = (settings?.languages ?? ["en"]).filter((l) => !!BUILTIN_TEXTS[l] || !!settings?.texts?.[l]);
  return list.length ? list : ["en"];
}
export function pickLanguage(settings: BannerSettings | undefined, rule: RegionRule, stored?: string | null): string {
  const enabled = enabledLanguages(settings);
  if (stored && enabled.includes(stored)) return stored;
  const nav = (globalThis as { navigator?: { languages?: readonly string[]; language?: string } }).navigator;
  for (const l of nav?.languages ?? [nav?.language ?? ""]) {
    const base = String(l).toLowerCase().split("-")[0]!;
    if (enabled.includes(base)) return base;
  }
  if (rule.language && enabled.includes(rule.language)) return rule.language;
  return enabled[0]!;
}
export function textsFor(settings: BannerSettings | undefined, lang: string, site: string): Texts {
  const base = BUILTIN_TEXTS[lang] ?? BUILTIN_TEXTS.en!;
  const own = settings?.texts?.[lang] ?? {};
  const out = { ...BUILTIN_TEXTS.en!, ...base } as Texts;
  for (const [k, v] of Object.entries(own)) if (typeof v === "string" && v.trim()) out[k as TextKey] = v;
  for (const k of Object.keys(out) as TextKey[]) out[k] = out[k].split("{site}").join(site);
  return out;
}
export function designFor(settings?: BannerSettings): BannerDesign {
  const d = { ...DEFAULT_DESIGN, ...(settings?.design ?? {}) };
  const color = (v: unknown, fallback: string) => (typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback);
  return {
    layout: ["bar", "box", "modal"].includes(d.layout) ? d.layout : "box",
    background: color(d.background, DEFAULT_DESIGN.background), text: color(d.text, DEFAULT_DESIGN.text),
    accent: color(d.accent, DEFAULT_DESIGN.accent), accentText: color(d.accentText, DEFAULT_DESIGN.accentText), border: color(d.border, DEFAULT_DESIGN.border),
    radius: Math.max(0, Math.min(32, Number(d.radius) || 0)), font: d.font === "inherit" ? "inherit" : "system",
  };
}
/** Inline styles for the banner container, per layout. */
export function containerStyle(d: BannerDesign): string {
  const font = d.font === "inherit" ? "font:inherit;font-size:14px;line-height:1.5" : "font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif";
  const common = `position:fixed;z-index:2147483000;background:${d.background};color:${d.text};border:1px solid ${d.border};box-shadow:0 18px 60px #0006;${font};max-height:80vh;overflow:auto;box-sizing:border-box`;
  if (d.layout === "bar") return `${common};left:0;right:0;bottom:0;padding:18px 24px;border-radius:${d.radius}px ${d.radius}px 0 0`;
  if (d.layout === "modal") return `${common};left:50%;top:50%;transform:translate(-50%,-50%);width:min(560px,calc(100vw - 32px));padding:24px;border-radius:${d.radius}px`;
  return `${common};left:16px;right:16px;bottom:16px;max-width:720px;margin:auto;padding:22px;border-radius:${d.radius}px`;
}
export function buttonStyle(d: BannerDesign, primary: boolean): string {
  const r = Math.min(d.radius, 12);
  return primary
    ? `padding:9px 14px;border-radius:${r}px;border:1px solid ${d.accent};background:${d.accent};color:${d.accentText};cursor:pointer;font:inherit;font-weight:600`
    : `padding:9px 14px;border-radius:${r}px;border:1px solid ${d.border};background:transparent;color:${d.text};cursor:pointer;font:inherit`;
}
