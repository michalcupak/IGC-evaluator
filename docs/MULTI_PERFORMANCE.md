# M6 – více výkonů z jednoho letu

Katalog a výpočetní požadavky M6. Rekordy, soutěže a optimalizace volných rekordních tratí jsou mimo rozsah.

Zdroje: `SC3-2025`, metodický `SC3C-2024a`; cesty a identity v `../references/rules/registry.json`. Strany jsou fyzické strany PDF. Platí `latest_at_evaluation` a aktualizace podle `RULES_SOURCES.md`.

## 1. Katalog podmínek

| Podmínka | Požadavek | SC3-2025 |
| --- | --- | --- |
| Stříbrná vzdálenost | Cílový fix nejméně 50 km od vypnutí **i** začátku rozjezdu; start ve vypnutí | 2.2.1a, str. 9 |
| Stříbrná vytrvalost | Nejméně 5 hodin | 2.2.1b, str. 9 |
| Stříbrné převýšení | Nejméně 1000 m | 2.2.1c, str. 9 |
| Zlatá vzdálenost | Nejméně 300 km, trať typu 1.4.2d–h | 2.2.2a, str. 9 |
| Zlatá vytrvalost | Nejméně 5 hodin | 2.2.2b, str. 9 |
| Zlaté převýšení | Nejméně 3000 m | 2.2.2c, str. 9 |
| Diamant na cíl | Nejméně 300 km, uzavřený návrat nebo trojúhelník; tvar trojúhelníku neomezen | 2.2.3a, str. 10 |
| Diamant na vzdálenost | Nejméně 500 km, trať typu 1.4.2d–h | 2.2.3b, str. 10 |
| Diamant za převýšení | Nejméně 5000 m | 2.2.3c, str. 10 |
| Diplomy | Od 750 km po 250 km, trať typu 1.4.2d–h; pouze nejvyšší dosažený stupeň | 2.2.4, str. 10 |

Limity vzdálenosti porovnávat s oficiální vzdáleností po příslušných srážkách, bez zobrazovacího zaokrouhlení (1.3.6–7, str. 7; 2.4.4, str. 11). Stříbrná vzdálenost vyžaduje také kontrolu ztráty výšky; samotný nejvzdálenější bod nestačí. Převýšení je vysoký bod minus předchozí nízký bod (1.3.5).

Jeden let může splnit více podmínek (2.2). Výsledek letu a historie pilota jsou oddělené. Celý stříbrný/zlatý odznak vyžaduje všechny tři podmínky; dříve uznané výkony určují, co pilotovi zbývá. Neznámá historie není prázdná. Aplikace neuděluje odznaky ani diplomy; uznání řeší NAC (2.0a, 2.2.5).

## 2. Samostatné varianty každého výkonu

Každý profil vlastní starty, cíle, úseky, pořadí OB a výškový zdroj. Vytrvalost a převýšení nepřebírají pásky vzdálenostní úlohy. Výkony mohou použít různé části letu (SC3C-2024a 2.9–2.10, str. 9–10).

Varianty respektují SC3 1.4.2d–h, 1.4.3–4 (str. 7–8): 3TP může použít 1–3 deklarované OB v libovolném pořadí; návrat/trojúhelník má vlastní omezení deklarace, uzavření a pořadí. Opakovaný waypoint vyžaduje opakovanou deklaraci. Nelze přejmenovat část úlohy na jiný typ (C 2.11). C-deklarace je neměnná; nárokovaná varianta se ukládá zvlášť.

Pro každou variantu ověřit návaznost od bezmotorového začátku, OB/cíl, orientaci sektorů/pásek, výšky a srážky. Nejbližší fix ani první průlet nejsou univerzální volba. Změna pořadí/cíle může změnit důkaz sektoru i vzdálenost (C 2.12, str. 10). Porovnávat oficiální výsledky, ne součty ramen.

Oprava vypnutí, začátku rozjezdu, přistání či průletu přepočítá závislé nároky a zneplatní dotčená potvrzení. Uchovat nezávislé volby ostatních nároků, předchozí revizi a důvod změny. Neponechat platný OB/cíl dosažený před svým startem.

## 3. Stav, pokrytí a vysvětlení

Pole `satisfaction` hodnotí podmínku v uvedeném výpočtovém rozsahu:

- `satisfied`: existuje doložená vyhovující varianta; zobrazit „výpočtem splněno“.
- `not_satisfied`: žádná přípustná varianta nevyhovuje při úplném pokrytí, nebo existuje doložená podmínka vylučující všechny varianty.
- `undetermined`: rozhodnutí závisí na chybějícím údaji, nejasnosti nebo neúplném prohledání.
- `unsupported`: potřebný profil, varianta či pravidlo nejsou implementovány.

Samostatné `searchCoverage` popíše období, typy tratí, starty/cíle, pořadí, výluky a důvod neúplnosti. Platný kladný důkaz stačí pro `satisfied` i při neúplném hledání. Selhání vybrané 500km trati či jedné varianty neopravňuje k záporu o celém letu. Důvod rozlišuje variantu, profil a celý prohledaný rozsah.

Každý závěr obsahuje ID profilu/pravidel, požadovanou a skutečnou hodnotu, jednotku, rozdíl proti limitu, srážky a použitý předpoklad. Připojit konkrétní článek/stranu a odkazy na řádky/fixy; u interpolace oba fixy a parametr. Kladný výsledek má ověřitelnou trať/úsek jako důkaz. Zamítnuté alternativy mají konkrétní porušenou podmínku a důkaz; nejsou globálním protipříkladem samy o sobě. Chybějící údaj uvést jménem, nenahradit nulou.

## 4. Doklady a přijetí

Výsledky jednotlivých nároků uvádějí `heightCorrectionMode` a použitý výškový zdroj. Volba `pressure_raw` umožňuje analýzu bez korekce a bez kalibračního dokumentu; neposkytuje výjimku z požadavků nároku. Chybějící potřebnou kalibraci nebo záměrně nepoužitou korekci popsat konkrétně ve stavu dokladů a použitelnosti výsledku. Nezaměnit ji automaticky za nedosažený číselný limit. Změna režimu přepočítá dotčené výškové výsledky, srážky a výběr variant; geometrické důkazy nezávislé na výšce zachová.

Formální přijetí je samostatné pole, bez výchozího „uznáno“. Uchovat stav podpisu, kontinuity/pohonu, sólo letu, OO kontroly, deklarace, loggeru a potřebných dalších FR souborů (2.0, 2.2.6, 2.3–2.4, 4.3–4.4). Chybějící podstatný doklad zůstává viditelný i vedle číselně splněné podmínky. Známý rozpor musí být zobrazen, ne skryt mezi neprovedenými kontrolami.

Neexistuje globální `calibrationValid` ani tichý GNSS fallback. Každý nárok posuzuje zdroj výšky, kalibraci a přístroj podle 2.4.3/2.4.6: Silver/Gold mají specifické možnosti GNSS s bezpečnostní rezervou; diamanty je nepřebírají. Diamond Height a diplom vyžadují kalibraci do 5 let před letem nebo 2 měsíců po něm; pro vyjmenované vzdálenostní diamanty platí nejnovější kalibrace bez periodického limitu. Výjimka deklarace pro 5 hodin se nepřenáší na jiné podmínky.

## 5. Přijetí M6

Ověření pokrývá více výkonů s různými body, úspěšnou alternativu po selhání první, zákaz záporu z neúplného hledání, stříbrný cíl splňující jen jednu vzdálenost, nízký bod až po maximu, změnu vypnutí a různou použitelnost stejných dokladů.

M6 byl 24. listopadu 2026 přijat v dokumentovaném rozsahu se známým omezením níže. Na jádru `m6-10` prošlo 106 testů z `npm test`, 10 prohlížečových testů v Chromiu a kontrola typů. Na pracovních kopiích sedmi reálných IGC zachovalo přidání kopií použitelných fixů kadenci i časy zjištěných mezer. Třináctá nezávislá revize potvrdila opravu zakrývání skutečných mezer včetně intervalu přes půlnoc a našla chybu v kontrole úplnosti.

### Známé omezení kontroly úplnosti

V souvislém úseku s kadencí 20 s lze chybu vyvolat posloupností `A(T)`, `V(T+20 s)`, `A(T)`, `A(T+20 s)`. Záznam `V` nemá použitelnou polohu ani tlakovou výšku a druhý `A(T)` je přesná kopie prvního. Kontrola úplnosti může přehlédnout, že poslední `A` pokrývá čas záznamu `V`. Kadence, seznam mezer i vypočtená doba zůstávají stejné. V reproduktoru s vytrvalostí 17 699 s se kvůli tomu stříbrná i zlatá vytrvalost zobrazí jako „Nerozhodnuto“ místo „V prohledaném úseku nesplněno“. Při 19 399 s oba nároky zachovají stav „Výpočtem splněno“, ale rozsah hledání je označen jako neúplný.

## 6. Rozsah implementovaného hledání

- Vytrvalost vychází z časované posloupnosti použitelných polohových nebo tlakových fixů podle SC3C 5.1c (str. 14 PDF). Konec bezmotorového úseku lze vybrat i v časovaném tlakovém fixu bez použitelné polohy. Bez zadaného konce se pracovní výpočet provede až po poslední časovaný fix. Mezera delší než minuta v posloupnosti použitelného času a záznamu rozdělí časový důkaz. Pokud mezi vypnutím a koncem varianty nastala dlouhá mezera nebo nejméně tři kratší výpadky podle pozorované kadence, kladný závěr této varianty čeká na ověření kontinuity. Ověření letu bez zapisovače podle SC3 2.4.1 je úkolem OO.
- SC3C 6.6 (str. 16–17 PDF) popisuje změny kadence zapisovače během letu. Výchozí i místní kadenci odhadujeme z intervalů mezi sousedními okamžiky s použitelným údajem. Při kontrole intervalu se procházejí i řádky mezi kopiemi krajních fixů. Použitelný fix pokrývá další záznamy se stejným časem. Každý čitelný nepokrytý čas uvnitř intervalu zůstává dokladem mezery. Interval s vynechaným B-záznamem z dalšího času se do odhadu nezapočítá. Místní kadenci určuje nejméně čtveřice podobných intervalů. U intervalů od 3 s je přípustný rozptyl 2 s. B-záznam bez použitelného údaje uvnitř mezery se eviduje samostatně, včetně záznamu s nečitelným časem. Okolní kadence doloženou mezeru nepřekryje. Podle SC3C 6.7 může kontinuitu při výpadku polohy podpořit zaznamenaný tlak s platným časem. Opakované kratší mezery posuzujeme podle SC3 4.3.5b (str. 17 PDF).
- Zadané skutečné přistání omezuje výkony i v případě, že vybraný konec analýzy leží později. Změna přistání z barogramu nebo v rozhraní Excelu vytvoří novou revizi a přepočítá přehled. Zaznamenaný cílový fix pro vzdálenost se hledá před známým přistáním. Tlaková stopa může překlenout i delší polohovou mezeru pro čas a návaznost výkonu podle SC3C 6.7. Pásky, OB a cílové polohy se dál dokládají použitelnou polohou. Formální posouzení kontinuity a pohonu zůstává samostatné podle SC3 2.4.5 a 2.4.7.
- U převýšení použije jádro dřívější nízký fix a pozdější vyšší fix. Pro stříbro a zlato lze výslovně použít GNSS z PR bez použitelné barometrické výšky. Použije se rezerva 100 m podle SC3 2.4.3c a 2.4.4. V ohraničeném úseku se úplnost hledání vytrvalosti posuzuje podle časové stopy a u převýšení také podle pokrytí zvoleným zdrojem výšek. Hledání stříbrné vzdálenosti vyžaduje úplné polohové pokrytí pro záporný závěr. Nepoužitelný záznam v čase, který doloží sousední použitelný fix, úplnost nemění. Rozpory se posuzují u toho zdroje, který daný důkaz používá. Shodný časovaný tlak lze použít pro převýšení i při rozporné poloze. U GNSS výšky se posuzují použitelné polohové fixy.
- Stříbrná vzdálenost prochází všechny časově přípustné polohové fixy v daném úseku. Pro ostatní vzdálenosti jádro zkouší přímou vzdálenost z vypnutí, deklarovaný cíl se dvěma páskami, 3TP v různých pořadích a uzavřené deklarované tratě. SC3 1.4.2 a 1.4.4 mají přednost tam, kde se tabulka možností liší od staršího metodického Annexu C 2.4.
- Při změně cílového fixu se mohou změnit orientace pásky a sektorů. Pro tuto geometrii se automaticky prověřuje omezený výběr fixů podle délky, srážek a dosažených zón. U 3TP se proměnlivý cíl zkouší v každém pořadí celé deklarace. Podmnožiny deklarovaných OB se zkoušejí s deklarovaným cílem. Pro zlatou vzdálenost, diamant na vzdálenost a diplom lze doplnit vlastní cílový fix. Hledání neřeší samostatný cíl se známou výškou místa dosednutí ani interpretaci záznamu pohonu. U delších vzdáleností se proto nevyvozuje celkové nesplnění ani nejvyšší možný stupeň diplomu.
- Pokud sousední ramena neurčují osu sektoru, lze použít válec s příslušnou srážkou. Geometrie s ramenem nulové délky zůstává v přehledu uvedena jako nepodporovaná varianta.
- Pro každou prokázanou pásku se ukládá nejlépe vycházející návazná kombinace startu a cíle. U průletu potvrzeného až za páskou je k dispozici také následný fix dokládající směr. Pro pásky a zóny se sousednost posuzuje v polohové stopě. Neplatnou časovou duplicitu lze překročit, pokud její čas spadá na jeden z krajních polohových fixů. Záznam v dalším, polohově nepokrytém čase ponechá průlet k posouzení. Původní indexy a řádky krajních fixů se uchovají. Přehled zpřístupňuje i silnější číselný kandidát, který čeká na doplnění kontinuity.
- Výsledek odkazuje na konkrétní vydání dokumentů v uloženém hodnocení. Bez aktuální verifikace sady zůstává číselný výsledek podmíněný. Přepočítané hodnocení ukládá všechny nároky s důkazy a rozsahem do pole `performances`. Varianta pro Excel zůstává v původním poli `claims` pro kompatibilitu již uložených hodnocení a mapování v4-3.
