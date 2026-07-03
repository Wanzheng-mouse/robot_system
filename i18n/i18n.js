import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { common as chCommon } from '../locales/ch/common'
import { common as enCommon } from '../locales/en/common'

i18n
  .use(initReactI18next)
  .init({
    resources: {
      ch: {
        translation: chCommon
      },
      en: {
        translation: enCommon
      }
    },
    lng: localStorage.getItem('language') || 'ch',
    fallbackLng: 'ch',
    interpolation: {
      escapeValue: false
    }
  })

// Save language preference to localStorage when it changes
i18n.on('languageChanged', (lng) => {
  localStorage.setItem('language', lng)
})

export default i18n
