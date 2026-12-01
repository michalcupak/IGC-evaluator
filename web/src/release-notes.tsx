import { useRef } from "react";

const releaseDate = new Intl.DateTimeFormat("cs-CZ", { dateStyle: "long", timeZone: "UTC" });
const displayDate = (date: string) => releaseDate.format(new Date(date));

const releases = [
  {
    version: "0.3.1",
    date: "2026-12-01",
    changes: [
      "Nabídka Vybraný důkaz uvádí označení deklarace, typ tratě, zkratky bodů v jejich pořadí a délku. Datum a čas průletu byly z popisků odebrány.",
    ],
  },
  {
    version: "0.3.0",
    date: "2026-12-01",
    changes: [
      "PDF hlášení pro rozhodčího spojuje více podmínek, jejich důkazy a místa pro ruční podpis. PDF a export do Excelu jsou na kartě Výstupy.",
      "Volba důkazu zobrazuje označení deklarace, názvy bodů a čas UTC. Členěný formulář hlášení se předvyplňuje z IGC, událostí a údajů pro Excel. Výšky vzletu a přistání přebírají aktivní režim tlakových výšek.",
      "Přehled výkonů zvýrazňuje deklarované varianty a umožňuje přepínat důkazy. Největší vzdálenost je v kartě Zdroj a důkazy.",
      "Na mapě lze skrýt názvy traťových bodů. Okolí bodu má měřítko 1 : 20 000 a Shift se šipkou posouvá výběr o deset fixů. Z nabídky událostí byla odebrána položka Počátek měření.",
      "Zpřesněno vyhodnocení IGC s opožděnými fixy. Kliknutí na verzi v patičce otevírá přehled změn.",
    ],
  },
  {
    version: "0.2.0",
    date: "2026-11-23",
    changes: [
      "Export Diamond Distance do přibalené šablony Excelu pro původní i kalibrované tlakové výšky.",
      "Přehled stříbrných a zlatých podmínek, diamantů a vzdálenostních diplomů z jednoho letu.",
      "Propojená mapa a barogram, návrhy letových událostí, volitelný mapový podklad a výška terénu.",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-11-22",
    changes: [
      "Import původního IGC, diagnostika fixů, čtení deklarace a měření vzdáleností WGS84.",
      "Výpočet Diamond Distance, výběr zájmových bodů a samostatný JSON hodnocení.",
      "Kontrola letového záznamu, import a ověření kalibračních dokladů.",
    ],
  },
] as const;

export function ReleaseNotes() {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button className="version-button" type="button" aria-haspopup="dialog" aria-controls="release-notes"
      onClick={() => dialog.current?.showModal()}>Verze v{__IGC_APP_VERSION__}</button>
    <span>Aktualizováno <time dateTime={__IGC_APP_UPDATED_AT__}>{displayDate(__IGC_APP_UPDATED_AT__)}</time></span>
    <dialog ref={dialog} className="release-notes" id="release-notes" aria-labelledby="release-notes-title">
      <header className="release-notes-header">
        <h2 id="release-notes-title">Přehled změn</h2>
        <form method="dialog"><button className="button small" autoFocus>Zavřít</button></form>
      </header>
      <div className="release-notes-body">
        {releases.map(({ version, date, changes }) => <section key={version}>
          <header><h3>v{version}</h3><time dateTime={date}>{displayDate(date)}</time></header>
          <ul>{changes.map((change) => <li key={change}>{change}</li>)}</ul>
        </section>)}
      </div>
    </dialog>
  </>;
}
