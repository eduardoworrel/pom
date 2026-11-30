import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/provider";
import { brand } from "../lib/brand";

export const LANGUAGES = [
  { id: "en", label: "English" },
  { id: "pt-BR", label: "Português (Brasil)" },
] as const;

/**
 * State of a language menu that opens on click: it closes on an outside click or on
 * Escape, handing the focus back to the trigger.
 */
export function useLanguageMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return { open, setOpen, rootRef, triggerRef };
}

/**
 * Shows only the flag of the current language; a click opens the submenu with the
 * options, and choosing one switches the language and closes the submenu.
 */
/** `menubar`: the top bar's bare glyph, with the list opening downward. */
export function LanguageFlags({ className, children, menubar = false }: { className?: string; children?: ReactNode; menubar?: boolean }) {
  const { locale, setLocale } = useI18n();
  const { open, setOpen, rootRef, triggerRef } = useLanguageMenu();
  const current = LANGUAGES.find((language) => language.id === locale) ?? LANGUAGES[0];
  const label = locale === "pt-BR" ? "Idioma" : "Language";

  const choose = (id: (typeof LANGUAGES)[number]["id"]) => {
    setLocale(id);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={rootRef} className={clsx("relative inline-flex items-center gap-1.5", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current.label}`}
        title={`${label}: ${current.label}`}
        onClick={() => setOpen((value) => !value)}
        className={menubar ? "flex h-6 w-7 items-center justify-center rounded-md transition-colors hover:bg-fg/10" : "flex h-8 w-10 items-center justify-center rounded-md border border-line transition-colors hover:border-line-strong"}
      >
        <img
          src={brand.flags[current.id]}
          alt=""
          aria-hidden="true"
          className="h-3.5 w-5 rounded-[2px] object-cover ring-1 ring-inset ring-black/20"
        />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label={label}
          className={clsx(
            "absolute z-50 flex min-w-[11rem] flex-col gap-0.5 rounded-md border border-line bg-surface p-1 shadow-panel",
            menubar ? "right-0 top-full mt-1.5" : "bottom-full left-0 mb-2",
          )}
        >
          {LANGUAGES.map((language) => (
            <button
              key={language.id}
              type="button"
              role="option"
              aria-selected={locale === language.id}
              onClick={() => choose(language.id)}
              className={clsx(
                "flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors",
                locale === language.id ? "bg-iris/12 text-fg" : "text-muted hover:bg-line hover:text-fg",
              )}
            >
              <img
                src={brand.flags[language.id]}
                alt=""
                aria-hidden="true"
                className="h-3.5 w-5 shrink-0 rounded-[2px] object-cover ring-1 ring-inset ring-black/20"
              />
              <span>{language.label}</span>
            </button>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}
