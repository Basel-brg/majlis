/** Interface language for messages built in the main process. Kept in step with the saved preference. */
let language: 'ar' | 'en' = 'ar'

export function setLanguage(value: 'ar' | 'en') {
  language = value
}

export const tr = (ar: string, en: string) => (language === 'en' ? en : ar)
