import type { TelephonyCallType } from '../interfaces/telephony.interface';
import type { CallLanguage, LocalizedText, QuestionnaireMessages } from './calling.types';

/** Used when a questionnaire leaves a system message blank. */
export const DEFAULT_MESSAGES: Required<Omit<QuestionnaireMessages, 'audio'>> = {
  disclosure: {
    en: 'This call is from Swarajya verification services and is recorded for verification and quality purposes.',
    hi: 'यह कॉल स्वराज्य वेरिफिकेशन सर्विसेज़ की ओर से है और सत्यापन एवं गुणवत्ता के लिए रिकॉर्ड की जा रही है।',
    gu: 'આ કૉલ સ્વરાજ્ય વેરિફિકેશન સર્વિસિસ તરફથી છે અને ચકાસણી તથા ગુણવત્તા માટે રેકોર્ડ કરવામાં આવે છે.',
  },
  intro: {},
  closing: {
    en: 'Thank you for your time. Goodbye.',
    hi: 'आपके समय के लिए धन्यवाद। नमस्ते।',
    gu: 'આપના સમય બદલ આભાર. આવજો.',
  },
  invalidInput: {
    en: 'Sorry, that is not a valid option.',
    hi: 'क्षमा करें, यह मान्य विकल्प नहीं है।',
    gu: 'માફ કરશો, આ માન્ય વિકલ્પ નથી.',
  },
  noInput: {
    en: 'We did not receive any input.',
    hi: 'हमें कोई इनपुट प्राप्त नहीं हुआ।',
    gu: 'અમને કોઈ ઇનપુટ મળ્યું નથી.',
  },
  incomplete: {
    en: 'We could not record your response. Our team may contact you again. Goodbye.',
    hi: 'हम आपका उत्तर दर्ज नहीं कर सके। हमारी टीम आपसे फिर संपर्क कर सकती है। नमस्ते।',
    gu: 'અમે આપનો જવાબ નોંધી શક્યા નહીં. અમારી ટીમ ફરી સંપર્ક કરી શકે છે. આવજો.',
  },
};

/** Spoken on calls without a questionnaire (notification-only calls). */
export const NOTIFICATION_MESSAGES: Record<TelephonyCallType, LocalizedText> = {
  INITIAL_SUBMISSION: {
    en: 'Your address verification request has been received. Our field executive may visit you shortly. Thank you.',
    hi: 'आपका पता सत्यापन अनुरोध प्राप्त हो गया है। हमारे फील्ड अधिकारी जल्द ही आपसे मिल सकते हैं। धन्यवाद।',
  },
  AGENT_ASSIGNED: {
    en: 'A field executive has been assigned to verify your address and will contact you soon. Thank you.',
    hi: 'आपके पते के सत्यापन के लिए फील्ड अधिकारी नियुक्त किया गया है और वह जल्द ही आपसे संपर्क करेगा। धन्यवाद।',
  },
  FINAL_REPORT: {
    en: 'Your address verification has been completed. Thank you for your cooperation.',
    hi: 'आपका पता सत्यापन पूरा हो गया है। आपके सहयोग के लिए धन्यवाद।',
  },
  RECALL: {
    en: 'This is a follow up call regarding your address verification. Thank you.',
    hi: 'यह आपके पता सत्यापन के संबंध में एक फॉलो-अप कॉल है। धन्यवाद।',
  },
  CUSTOM: {
    en: 'This is a call regarding your address verification. Thank you.',
    hi: 'यह आपके पता सत्यापन के संबंध में कॉल है। धन्यवाद।',
  },
  VERIFICATION_UPDATE: {
    en: 'There is an update on your address verification. Our team will contact you if anything is needed. Thank you.',
    hi: 'आपके पता सत्यापन पर एक अपडेट है। आवश्यकता होने पर हमारी टीम आपसे संपर्क करेगी। धन्यवाद।',
  },
  REVISIT_NOTIFICATION: {
    en: 'Our field executive needs to visit your address again to complete the verification. Thank you.',
    hi: 'सत्यापन पूरा करने के लिए हमारे फील्ड अधिकारी को आपके पते पर फिर से आना होगा। धन्यवाद।',
  },
};

export function pickText(
  text: LocalizedText | undefined,
  language: CallLanguage,
  fallbackLanguage: CallLanguage,
): string | null {
  const v = text?.[language]?.trim() || text?.[fallbackLanguage]?.trim();
  return v || null;
}
