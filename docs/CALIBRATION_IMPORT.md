# Import a opakované použití kalibrací

## Rozsah a etapy

M1 implementuje oba níže uvedené režimy tlakové výšky, číselný vstup kalibrace a import ověřeného JSON. Nové hodnocení lze zahájit a analyzovat bez kalibrace; její import není povinný. Rozhraní M4 musí umožnit volitelně načíst PDF, JPG a PNG: zobrazit originál, připravit návrh tabulky a umožnit opravu a potvrzení. Ruční vstup je záložní cesta. Rukopis, poškozené skeny a samotné grafy patří do pozdější etapy.

## Volba režimu tlakové výšky

| Režim | Použitá výška a podmínky |
| --- | --- |
| `pressure_raw` | Původní tlaková výška z IGC bez dodatečné korekce podle kalibrační tabulky. Kalibrace není výpočetním vstupem; může být dostupná jako nepoužitá reference. |
| `pressure_calibrated` | Tlaková výška korigovaná konkrétní potvrzenou revizí kalibrace pro daný přístroj. Zapnutí vyžaduje její explicitní výběr. |

Výchozí režim nového hodnocení je `pressure_raw`. Nalezení uložené kalibrace, její import ani potvrzení přepisu samy korekci nezapínají. Uživatel ji zapne výslovně; rozhraní, výsledky a export musí uvádět použitý režim. Obnovení uloženého hodnocení zachová uložený režim i vazby a nepoužije výchozí nastavení pro nový let.

`pressure_raw` nikdy neznamená GNSS výšku. V obou režimech chybějící nebo nepoužitelná tlaková výška zůstane nedostupná; nenahrazovat ji nulou ani GNSS. V `pressure_calibrated` také fix mimo potvrzený rozsah kalibrace nemá použitelnou kalibrovanou výšku. Neprovádět tichý přechod na raw, částečné míchání režimů ani extrapolaci bez doložené politiky. Dotčený výsledek označit jako nevyhodnocený s důvodem; nezávislá geometrická analýza pokračuje. Přechod na raw je samostatná volba uživatele.

Změna režimu přepočítá závislé výšky, výškové rozdíly, kandidáty převýšení, srážky a výsledky nároků i nový export. Zneplatní jejich dotčená potvrzení a dříve připravený export již nesmí označovat jako aktuální. Pro stejnou variantu trati se souřadnice, geometrie zón, vodorovné vzdálenosti a průsečíky samotnou změnou výškového režimu nemění; zachovat nezávislé volby a potvrzení. Změněné srážky ale mohou změnit výběr nejvýhodnější varianty; nově vybraná varianta pak musí mít své odpovídající geometrické důkazy. Původní soubory a uložené revize hodnocení zůstávají dohledatelné.

Soubor hodnocení ukládá režim a v `pressure_calibrated` identitu, revizi a hash skutečně použité kalibrace. V `pressure_raw` eviduje, že korekce nebyla použita; případnou dostupnou kalibraci uchová odděleně jako nepoužitou referenci. Import samotného JSON kalibrace nemění režim hodnocení. Pokud při obnově chybí použitá kalibrace, označit závislý přepočet jako nedostupný; uložené hodnocení nepřepnout potichu na raw.

## Získání návrhu

Původní bajty a SHA-256 dokumentu se uchovají. Otočení, výřez, změna kontrastu a vykreslení PDF vytvoří pouze odvozený náhled.

| Vstup | Postup |
| --- | --- |
| PDF s textovou tabulkou | Extrahovat text i polohu; rekonstruovat řádky a sloupce. Textová vrstva sama nezaručuje správné pořadí. |
| Sken PDF nebo fotografie tabulky | Lokální OCR vytvoří návrh hodnot a nejasností; uživatel jej porovná s obrazem. |
| Graf bez číselné tabulky | Označit automatický import jako nepodporovaný. Nabídnout ruční vstup z doložených údajů; body neodhadovat. |

Rozhraní zobrazí zdroj a editovatelnou tabulku vedle sebe. Každá převzatá hodnota má původ: stránku a místo/výřez, původní text, metodu získání a případný převod. Ruční oprava uchová předchozí hodnotu a označení zásahu. Nečitelné znaky a rozporné údaje zůstávají nevyřešené; skóre OCR není potvrzením správnosti.

Návrh má stav `draft`. Až po kontrole uživatelem získá `confirmed`; předtím nesmí být použit pro korekci výšek ani jako potvrzený podklad exportu. Nepotvrzená nebo chybějící kalibrace neblokuje práci v `pressure_raw`. Potvrzuje se přepis všech použitých hodnot a identifikačních údajů, nikoli formální certifikace ani zapnutí korekce.

## Význam a kontroly údajů

- Kanonickými daty jsou indikovaná tlaková výška a odpovídající etalon ISA. Jednotky jsou výslovné; uchovat původní hodnoty i převod na metry. Sloupec tlaku v hPa není výška.
- Potvrdit význam sloupců. „Chyba“ může mít opačné znaménko než „korekce“. Je-li uvedena korekce k přičtení, ověřit `etalon − indikace = korekce` v přesnosti zdroje. Rozpor neřešit tichým výběrem dvou sloupců.
- Chybějící údaj není nula. Záporné indikace mohou být platné. Kontrolovat pořadí bodů, duplicity a monotónnost mapování. Chybějící číslo, jednotku, datum ani identitu přístroje nedoplňovat odhadem.
- Uchovat výrobce, model, sériové číslo/IGC identifikátor a datum kalibrace včetně zdrojového zápisu. Nejasné datum vyžaduje vyřešení; nenahrazovat je dnešním datem ani názvem souboru.
- Samostatné větve UP/DOWN zachovat. Chybějící DOWN není nula ani kopie UP. Výslednou certifikovanou tabulku použít přednostně. Průměr indikací jako v přiloženém Excelu je konkrétní metoda, ne univerzální pravidlo; jiný podklad potřebuje doloženou politiku sloučení. Větev nevolit podle okamžitého stoupání/klesání kluzáku.
- Uchovat všechny řádky. V `pressure_calibrated` lomená lineární interpolace mapuje indikaci na etalon; mimo potvrzený rozsah bez doložené politiky neextrapolovat. V `pressure_raw` se toto mapování neprovádí. Neměnit IGC a nezaměňovat převod za QNH korekci.

## Opakované použití a záloha

Kalibrace má stabilní ID, revizi, hash originálu, potvrzená data, metodu zpracování a záznam kdo/kdy přepis potvrdil. K letu se přiřazuje podle ověřené identity přístroje, nikoli podobnosti názvů. Samotný model nebo kód bez výrobce nestačí. Stejný hash lze rozpoznat jako již zpracovaný zdroj.

Další lety stejného přístroje nevyžadují nové OCR ani potvrzení nezměněného přepisu; zapnutí korekce v novém hodnocení zůstává explicitní. Změna dat, jednotek, identity nebo metody vytvoří novou revizi `draft`; staré hodnocení zachová původní revizi. Při použití nové potvrzené revize přepočítat závislé výsledky a zneplatnit dotčená potvrzení. Úprava pouze nepoužité reference nemění výpočty v `pressure_raw`.

Uživatel musí umět kalibraci exportovat a obnovit z verzovaného JSON mimo prohlížeč. JSON obsahuje data, původ, revizi a hash/odkaz na originál; původní PDF či obrázek musí být rovněž uložitelný. Úložiště prohlížeče není jediná záloha. Import JSON ověří schéma a integritu vazeb; chybějící originál označí a nepotvrdí jeho kontrolu.

## Doklad, nárok a zdroje

Volitelnost korekce v aplikaci není prohlášením, že ji pravidla nevyžadují. Každý nárok samostatně posoudí použitý režim, požadovaný výškový zdroj, podklady a jejich způsobilost. Vypnutí korekce ani shodný číselný výsledek nepromění chybějící požadovaný důkaz v úspěšnou kontrolu. Chybějící důkaz se odliší od prokázaného nesplnění výkonu; režim raw sám nárok automaticky nepotvrzuje ani nezamítá.

Ověřený přepis je oddělený od použitelnosti kalibrace pro každý hodnocený nárok. Evidovat shodu přístroje, stav dokladu, nejnovější dostupnou tabulku, potřebný rozsah a případné časové podmínky. Jeden let může mít několik nároků s rozdílnými požadavky; nepoužívat jeden univerzální příznak platnosti. Samotné OCR neověřuje podpis kalibrátora ani jeho oprávnění.

Annex B 2.1.4.1–4 (PDF str. 19) požaduje korekční tabulku a použití tlakových výšek z IGC. Annex C 3.4 (PDF str. 12) připouští lineární interpolaci. Rozdílné požadavky podle nároku určuje SC3 2.4.6 a 3.3.5; přehled obsahuje Annex C 5.2 (PDF str. 14). Přesná vydání a další vazby jsou v `FAI_RULES_REVIEW.md` a `RULES_SOURCES.md`.

## FAP a ověření implementace

FAP je sken s čitelnou tabulkou dvanácti dvojic až do etalonu 9000 m. Velký graf má na vodorovné ose čas zkoušky, nikoli indikovanou výšku. Získávat tabulku; etalon nikdy neodvozovat zaokrouhlením plateau. Dvanáct není maximum aplikace. Deset řádků Excelu je omezení adaptéru podle `EXCEL_EXPORT.md`; úplná kalibrace se kvůli němu nezkracuje.

Ověřit skutečný import FAP proti potvrzenému JSON a cílené případy: OCR záměnu číslice či znaménka, rozporný kontrolní sloupec, m/ft, prázdné DOWN versus nulu, nejasné datum, záměnu přístroje, rozsah mimo tabulku a graf bez etalonů. Ověřit obnovu JSON, zachování všech řádků a zrušení potvrzení po opravě včetně následného přepočtu.

Pro oba režimy ověřit: nový let bez kalibrace v raw; import potvrzené kalibrace bez automatického zapnutí; explicitní přepnutí a změnu pouze závislých výsledků/potvrzení; zachování geometrie; chybějící tlakovou výšku a fix mimo kalibrační rozsah bez fallbacku; rozlišení použité a nepoužité kalibrace; obnovu uloženého režimu. Kalibrované referenční testy musí `pressure_calibrated` volit výslovně. U FAP má fix 08:59:18 v raw 831 m a po korekci 833,6653386454184 m; číselná shoda testu neověřuje způsobilost nároku. Ověřit také, že volba raw neobejde pravidlo požadující kalibraci a že nepoužitá kalibrační reference neovlivní raw výsledek.

OCR může používat místně běžící model. Výpočetní jádro je deterministické a nepotřebuje LLM. Cloudové AI čtení smí být pouze volitelná pomoc po vědomém souhlasu s odesláním konkrétního dokumentu; žádný skrytý přenos. Potvrzená kalibrace funguje i bez OCR, AI a sítě.

Pro offline OCR musí být jeho knihovna a modelová data přibalené nebo předem uložené. Případné první stažení modelu popsat odděleně od zpracování dokumentu; stažení modelu není oprávněním odesílat vstupní sken.
