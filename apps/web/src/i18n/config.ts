import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

import en from './locales/en.json'
import { registerWidgetTranslations } from '@nostube/widgets/i18n'

// Only the fallback language ships in the app shell; the others (~80 KB each) load on demand.
const locales = import.meta.glob<Record<string, unknown>>(
  ['./locales/*.json', '!./locales/en.json'],
  { import: 'default' }
)

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
    },
    fallbackLng: 'en',
    debug: false,
    interpolation: {
      escapeValue: false, // React already escapes values
    },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupLocalStorage: 'i18nextLng',
    },
    // A language loaded after a switch re-renders the translated components.
    react: { bindI18nStore: 'added' },
  })

// The shared widgets bring their own strings; keys defined above win.
registerWidgetTranslations(i18n)

async function loadLocale(language: string | undefined) {
  const lng = language?.split('-')[0]
  const load = locales[`./locales/${lng}.json`]
  if (!lng || !load) return
  // deep + overwrite: app keys win over the widget strings registered above.
  i18n.addResourceBundle(lng, 'translation', await load(), true, true)
}

i18n.on('languageChanged', language => void loadLocale(language))

/** Resolves once the detected language is loaded; await it before the first render. */
export const i18nReady = loadLocale(i18n.language).catch(() => {})

export default i18n
