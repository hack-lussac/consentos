// Email wording for the public privacy request page, in the languages the page offers.
// {org} {name} {link} {ref} are filled in by the service. Have a native speaker review before relying on these.
export const LANGS = ["en", "hi", "bn", "ta", "te", "mr", "gu", "kn", "ml", "pa"] as const;
export type Lang = (typeof LANGS)[number];

interface Mail { confirmSubject: string; confirmBody: string; doneSubject: string; doneBody: string }

export const MAIL: Record<Lang, Mail> = {
  en: {
    confirmSubject: "Confirm your privacy request to {org}",
    confirmBody: "Hello {name},\n\nWe received a privacy request for {org}. To confirm that this email address is yours, open this link within 48 hours:\n{link}\n\nIf you did not make this request, ignore this email and nothing will happen.",
    doneSubject: "We received your privacy request ({ref})",
    doneBody: "Hello {name},\n\n{org} has received your privacy request. Your reference is {ref}. You will get a reply by email.",
  },
  hi: {
    confirmSubject: "{org} को भेजे गए आपके गोपनीयता अनुरोध की पुष्टि करें",
    confirmBody: "नमस्ते {name},\n\nहमें {org} के लिए आपका गोपनीयता अनुरोध मिला है। यह पुष्टि करने के लिए कि यह ईमेल पता आपका है, 48 घंटे के भीतर यह लिंक खोलें:\n{link}\n\nयदि आपने यह अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें; कुछ नहीं होगा।",
    doneSubject: "हमें आपका गोपनीयता अनुरोध मिल गया ({ref})",
    doneBody: "नमस्ते {name},\n\n{org} को आपका गोपनीयता अनुरोध मिल गया है। आपका संदर्भ क्रमांक {ref} है। आपको ईमेल से उत्तर मिलेगा।",
  },
  bn: {
    confirmSubject: "{org}-কে পাঠানো আপনার গোপনীয়তা অনুরোধ নিশ্চিত করুন",
    confirmBody: "নমস্কার {name},\n\nআমরা {org}-এর জন্য আপনার গোপনীয়তা অনুরোধ পেয়েছি। এই ইমেল ঠিকানাটি আপনার তা নিশ্চিত করতে ৪৮ ঘণ্টার মধ্যে এই লিঙ্কটি খুলুন:\n{link}\n\nআপনি এই অনুরোধ না করে থাকলে এই ইমেল উপেক্ষা করুন; কিছুই হবে না।",
    doneSubject: "আমরা আপনার গোপনীয়তা অনুরোধ পেয়েছি ({ref})",
    doneBody: "নমস্কার {name},\n\n{org} আপনার গোপনীয়তা অনুরোধ পেয়েছে। আপনার রেফারেন্স {ref}। আপনি ইমেলে উত্তর পাবেন।",
  },
  ta: {
    confirmSubject: "{org} நிறுவனத்திற்கான உங்கள் தனியுரிமைக் கோரிக்கையை உறுதிப்படுத்தவும்",
    confirmBody: "வணக்கம் {name},\n\n{org} நிறுவனத்திற்கான உங்கள் தனியுரிமைக் கோரிக்கை எங்களுக்குக் கிடைத்தது. இந்த மின்னஞ்சல் முகவரி உங்களுடையது என்பதை உறுதிப்படுத்த, 48 மணி நேரத்திற்குள் இந்த இணைப்பைத் திறக்கவும்:\n{link}\n\nநீங்கள் இந்தக் கோரிக்கையை வைக்கவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணிக்கவும்; எதுவும் நடக்காது.",
    doneSubject: "உங்கள் தனியுரிமைக் கோரிக்கை கிடைத்தது ({ref})",
    doneBody: "வணக்கம் {name},\n\n{org} உங்கள் தனியுரிமைக் கோரிக்கையைப் பெற்றுள்ளது. உங்கள் குறிப்பு எண் {ref}. உங்களுக்கு மின்னஞ்சலில் பதில் வரும்.",
  },
  te: {
    confirmSubject: "{org}కు మీ గోప్యతా అభ్యర్థనను నిర్ధారించండి",
    confirmBody: "నమస్కారం {name},\n\n{org} కోసం మీ గోప్యతా అభ్యర్థన మాకు అందింది. ఈ ఇమెయిల్ చిరునామా మీదేనని నిర్ధారించడానికి, 48 గంటల్లోపు ఈ లింక్‌ను తెరవండి:\n{link}\n\nమీరు ఈ అభ్యర్థన చేయకపోతే, ఈ ఇమెయిల్‌ను విస్మరించండి; ఏమీ జరగదు.",
    doneSubject: "మీ గోప్యతా అభ్యర్థన అందింది ({ref})",
    doneBody: "నమస్కారం {name},\n\n{org}కు మీ గోప్యతా అభ్యర్థన అందింది. మీ సూచన సంఖ్య {ref}. మీకు ఇమెయిల్ ద్వారా సమాధానం వస్తుంది.",
  },
  mr: {
    confirmSubject: "{org} ला पाठवलेल्या तुमच्या गोपनीयता विनंतीची पुष्टी करा",
    confirmBody: "नमस्कार {name},\n\nआम्हाला {org} साठी तुमची गोपनीयता विनंती मिळाली आहे. हा ईमेल पत्ता तुमचा आहे याची पुष्टी करण्यासाठी, ४८ तासांच्या आत ही लिंक उघडा:\n{link}\n\nतुम्ही ही विनंती केली नसेल, तर हा ईमेल दुर्लक्षित करा; काहीही होणार नाही.",
    doneSubject: "आम्हाला तुमची गोपनीयता विनंती मिळाली ({ref})",
    doneBody: "नमस्कार {name},\n\n{org} ला तुमची गोपनीयता विनंती मिळाली आहे. तुमचा संदर्भ क्रमांक {ref} आहे. तुम्हाला ईमेलने उत्तर मिळेल.",
  },
  gu: {
    confirmSubject: "{org} ને મોકલેલી તમારી ગોપનીયતા વિનંતીની પુષ્ટિ કરો",
    confirmBody: "નમસ્તે {name},\n\nઅમને {org} માટે તમારી ગોપનીયતા વિનંતી મળી છે. આ ઈમેલ સરનામું તમારું છે તેની પુષ્ટિ કરવા માટે, ૪૮ કલાકની અંદર આ લિંક ખોલો:\n{link}\n\nજો તમે આ વિનંતી કરી ન હોય, તો આ ઈમેલને અવગણો; કંઈ થશે નહીં.",
    doneSubject: "અમને તમારી ગોપનીયતા વિનંતી મળી ગઈ ({ref})",
    doneBody: "નમસ્તે {name},\n\n{org} ને તમારી ગોપનીયતા વિનંતી મળી છે. તમારો સંદર્ભ નંબર {ref} છે. તમને ઈમેલ દ્વારા જવાબ મળશે.",
  },
  kn: {
    confirmSubject: "{org} ಗೆ ನಿಮ್ಮ ಗೌಪ್ಯತಾ ವಿನಂತಿಯನ್ನು ದೃಢೀಕರಿಸಿ",
    confirmBody: "ನಮಸ್ಕಾರ {name},\n\n{org} ಗಾಗಿ ನಿಮ್ಮ ಗೌಪ್ಯತಾ ವಿನಂತಿ ನಮಗೆ ತಲುಪಿದೆ. ಈ ಇಮೇಲ್ ವಿಳಾಸ ನಿಮ್ಮದೇ ಎಂದು ದೃಢೀಕರಿಸಲು, 48 ಗಂಟೆಗಳೊಳಗೆ ಈ ಲಿಂಕ್ ತೆರೆಯಿರಿ:\n{link}\n\nನೀವು ಈ ವಿನಂತಿಯನ್ನು ಮಾಡದಿದ್ದರೆ, ಈ ಇಮೇಲ್ ಅನ್ನು ನಿರ್ಲಕ್ಷಿಸಿ; ಏನೂ ಆಗುವುದಿಲ್ಲ.",
    doneSubject: "ನಿಮ್ಮ ಗೌಪ್ಯತಾ ವಿನಂತಿ ತಲುಪಿದೆ ({ref})",
    doneBody: "ನಮಸ್ಕಾರ {name},\n\n{org} ಗೆ ನಿಮ್ಮ ಗೌಪ್ಯತಾ ವಿನಂತಿ ತಲುಪಿದೆ. ನಿಮ್ಮ ಉಲ್ಲೇಖ ಸಂಖ್ಯೆ {ref}. ನಿಮಗೆ ಇಮೇಲ್ ಮೂಲಕ ಉತ್ತರ ಸಿಗುತ್ತದೆ.",
  },
  ml: {
    confirmSubject: "{org}-ലേക്കുള്ള നിങ്ങളുടെ സ്വകാര്യതാ അഭ്യർത്ഥന സ്ഥിരീകരിക്കുക",
    confirmBody: "നമസ്കാരം {name},\n\n{org}-നുള്ള നിങ്ങളുടെ സ്വകാര്യതാ അഭ്യർത്ഥന ഞങ്ങൾക്ക് ലഭിച്ചു. ഈ ഇമെയിൽ വിലാസം നിങ്ങളുടേതാണെന്ന് സ്ഥിരീകരിക്കാൻ 48 മണിക്കൂറിനുള്ളിൽ ഈ ലിങ്ക് തുറക്കുക:\n{link}\n\nനിങ്ങൾ ഈ അഭ്യർത്ഥന നടത്തിയിട്ടില്ലെങ്കിൽ ഈ ഇമെയിൽ അവഗണിക്കുക; ഒന്നും സംഭവിക്കില്ല.",
    doneSubject: "നിങ്ങളുടെ സ്വകാര്യതാ അഭ്യർത്ഥന ലഭിച്ചു ({ref})",
    doneBody: "നമസ്കാരം {name},\n\n{org}-ന് നിങ്ങളുടെ സ്വകാര്യതാ അഭ്യർത്ഥന ലഭിച്ചു. നിങ്ങളുടെ റഫറൻസ് {ref}. ഇമെയിലിൽ മറുപടി ലഭിക്കും.",
  },
  pa: {
    confirmSubject: "{org} ਨੂੰ ਭੇਜੀ ਤੁਹਾਡੀ ਪਰਦੇਦਾਰੀ ਬੇਨਤੀ ਦੀ ਪੁਸ਼ਟੀ ਕਰੋ",
    confirmBody: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {name},\n\nਸਾਨੂੰ {org} ਲਈ ਤੁਹਾਡੀ ਪਰਦੇਦਾਰੀ ਬੇਨਤੀ ਮਿਲੀ ਹੈ। ਇਹ ਪੁਸ਼ਟੀ ਕਰਨ ਲਈ ਕਿ ਇਹ ਈਮੇਲ ਪਤਾ ਤੁਹਾਡਾ ਹੈ, 48 ਘੰਟਿਆਂ ਦੇ ਅੰਦਰ ਇਹ ਲਿੰਕ ਖੋਲ੍ਹੋ:\n{link}\n\nਜੇ ਤੁਸੀਂ ਇਹ ਬੇਨਤੀ ਨਹੀਂ ਕੀਤੀ, ਤਾਂ ਇਸ ਈਮੇਲ ਨੂੰ ਅਣਡਿੱਠਾ ਕਰੋ; ਕੁਝ ਨਹੀਂ ਹੋਵੇਗਾ।",
    doneSubject: "ਸਾਨੂੰ ਤੁਹਾਡੀ ਪਰਦੇਦਾਰੀ ਬੇਨਤੀ ਮਿਲ ਗਈ ({ref})",
    doneBody: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {name},\n\n{org} ਨੂੰ ਤੁਹਾਡੀ ਪਰਦੇਦਾਰੀ ਬੇਨਤੀ ਮਿਲ ਗਈ ਹੈ। ਤੁਹਾਡਾ ਹਵਾਲਾ ਨੰਬਰ {ref} ਹੈ। ਤੁਹਾਨੂੰ ਈਮੇਲ ਰਾਹੀਂ ਜਵਾਬ ਮਿਲੇਗਾ।",
  },
};

export function fill(t: string, v: Record<string, string>): string {
  return t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");
}
export const isLang = (l: unknown): l is Lang => typeof l === "string" && (LANGS as readonly string[]).includes(l);
