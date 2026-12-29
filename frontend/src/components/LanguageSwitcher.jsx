import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import useI18n from '../i18n/useI18n.js';

function LanguageSwitcher() {
  const { language, setLanguage, t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const triggerRef = useRef(null);
  const menuId = useId();
  const options = [
    { value: 'id', shortLabel: 'ID', label: t('Bahasa Indonesia') },
    { value: 'en', shortLabel: 'EN', label: t('English') },
  ];

  useEffect(() => {
    if (!isOpen) return undefined;

    const handlePointerDown = (event) => {
      if (!dropdownRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className="language-switcher" ref={dropdownRef}>
      <button
        ref={triggerRef}
        type="button"
        className="language-switcher__trigger"
        aria-label={t('Bahasa')}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
        onClick={() => setIsOpen((previous) => !previous)}
      >
        <span>{options.find((option) => option.value === language)?.shortLabel || 'ID'}</span>
        <ChevronDown
          className="language-switcher__chevron"
          size={14}
          aria-hidden="true"
        />
      </button>
      {isOpen && (
        <div
          id={menuId}
          className="language-switcher__menu"
          role="menu"
          aria-label={t('Bahasa')}
        >
          {options.map((option) => {
            const isSelected = option.value === language;
            return (
              <button
                key={option.value}
                type="button"
                className={`language-switcher__option${isSelected ? ' is-active' : ''}`}
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  setLanguage(option.value);
                  setIsOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span>{option.label}</span>
                <span className="language-switcher__indicator" aria-hidden="true">
                  {isSelected && <Check size={16} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default LanguageSwitcher;
