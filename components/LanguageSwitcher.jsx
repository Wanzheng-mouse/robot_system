import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const languages = [
  {
    code: 'ch',
    label: '中文',
    short: 'CN',
    flag: '🇨🇳',
  },
  {
    code: 'en',
    label: 'English',
    short: 'EN',
    flag: '🇬🇧',
  },
]

export default function LanguageSwitcher() {
  const { i18n } = useTranslation()
  const [open, setOpen] = useState(false)

  const current =
    languages.find((lang) => lang.code === i18n.language) || languages[0]

  const changeLanguage = (code) => {
    i18n.changeLanguage(code)
    setOpen(false)
  }

  return (
    <div className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="
          group
          inline-flex items-center gap-1.5
          h-8 px-2
          rounded-full
          border
          bg-white
          text-slate-700
          shadow-sm
          transition-all duration-200
          hover:shadow-md
          active:scale-95
        "
        style={{
          borderColor: 'rgba(139, 92, 246, 0.25)',
        }}
      >
        <span className="text-sm leading-none">{current.flag}</span>
        <span className="text-[11px] font-semibold tracking-wide">
          {current.short}
        </span>

        <span
          className={`
            ml-0.5 text-[9px] transition-transform duration-200
            ${open ? 'rotate-180' : 'rotate-0'}
          `}
          style={{ color: '#8b5cf6' }}
        >
          ▼
        </span>
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close language menu"
            className="fixed inset-0 z-20 cursor-default"
            onClick={() => setOpen(false)}
          />

          <div
            className="
              absolute right-0 top-10 z-30
              w-28
              rounded-xl
              border
              bg-white
              p-1
              shadow-lg
            "
            style={{
              borderColor: 'rgba(139, 92, 246, 0.18)',
            }}
          >
            {languages.map((lang) => {
              const isActive = i18n.language === lang.code

              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => changeLanguage(lang.code)}
                  className={`
                    flex w-full items-center gap-2
                    rounded-lg px-2 py-1.5
                    text-left text-xs
                    transition-all duration-150
                    ${
                      isActive
                        ? 'text-white'
                        : 'text-slate-700 hover:bg-violet-50'
                    }
                  `}
                  style={
                    isActive
                      ? {
                          backgroundColor: '#8b5cf6',
                        }
                      : undefined
                  }
                >
                  <span className="text-sm leading-none">{lang.flag}</span>
                  <span className="flex-1 font-medium">{lang.short}</span>
                  {isActive && (
                    <span className="text-[10px] font-bold">✓</span>
                  )}
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}