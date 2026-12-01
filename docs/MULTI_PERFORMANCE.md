# M6 – více výkonů z jednoho letu

Katalog a výpočetní požadavky M6. Rekordy, soutěže a optimalizace volných rekordních tratí jsou mimo rozsah.

Přehled používá `SC3-2025`, `SC3B-AL15` a metodický `SC3C-2024a`. Cesty a identity jsou v `../references/rules/registry.json`. Strany jsou fyzické strany PDF. Aktualizaci vydání popisuje `RULES_SOURCES.md`.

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

- Vytrvalost vychází z časované posloupnosti polohových nebo tlakových fixů podle SC3C 5.1c (str. 14 PDF). U stejného času stačí pro návaznost přítomnost měření. Konec bezmotorového úseku lze vybrat i v časovaném tlakovém fixu bez použitelné polohy. Mezery v záznamu nezkracují výpočet do vybraného konce. Pro mezeru přes 20 s se zobrazí upozornění podle nastavení aplikace. Přes 60 s se zobrazí požadavek na druhý záznam. Varianta zasahující takovou mezeru zůstává k posouzení. Splnění lze doložit nezávislým výsledkem před mezerou. SC3 4.3.5b řeší při více zapisovačích také četné kratší mezery. Posouzení jejich vlivu je úkolem hodnotitele.
- Kadence a její změny pomáhají rozpoznat výpadek podle SC3C 6.6. B-záznamy s nepoužitelnými údaji uvnitř mezery se evidují včetně původních řádků. Při výpadku polohy lze pro kontinuitu použít tlakovou stopu podle SC3C 6.7. Kapitola SC3C 10.7 doporučuje porovnat čas, výšku a polohu okolních fixů.
- SC3B-AL15 v heslech *Fix Time* a *Missed Fix/Fixes* (str. 7–8 PDF) rozlišuje drobné časové anomálie a výpadky. U sekvence kroků 0 a 2 s ohraničené jednosekundovou kadencí lze pro návrh přistání použít sousední jednoznačné polohy. Originální časy a řádky se uchovávají podle [technické specifikace IGC AL10](../references/rules/igc_specification_january_2026_with_al10_0.pdf), § 3.4 a A4.1.
- Zadané skutečné přistání omezuje výkony i v případě, že vybraný konec analýzy leží později. Změna přistání z barogramu nebo v rozhraní Excelu vytvoří novou revizi a přepočítá přehled. Zaznamenaný cílový fix pro vzdálenost se hledá před známým přistáním. Tlaková stopa může překlenout i delší polohovou mezeru pro čas a návaznost výkonu podle SC3C 6.7. Pásky, OB a cílové polohy se dál dokládají použitelnou polohou. Formální posouzení kontinuity a pohonu zůstává samostatné podle SC3 2.4.5 a 2.4.7.
- U převýšení použije jádro dřívější nízký fix a pozdější vyšší fix. Pro stříbro a zlato lze výslovně použít GNSS z PR bez použitelné barometrické výšky. Použije se rezerva 100 m podle SC3 2.4.3c a 2.4.4. V ohraničeném úseku se úplnost hledání vytrvalosti posuzuje podle časové stopy a u převýšení také podle pokrytí zvoleným zdrojem výšek. Hledání stříbrné vzdálenosti vyžaduje úplné polohové pokrytí pro záporný závěr. Nepoužitelný záznam v čase, který doloží sousední použitelný fix, úplnost nemění. Rozpory se posuzují u toho zdroje, který daný důkaz používá. Shodný časovaný tlak lze použít pro převýšení i při rozporné poloze. U GNSS výšky se posuzují použitelné polohové fixy.
- Stříbrná vzdálenost prochází všechny časově přípustné polohové fixy v daném úseku. Pro ostatní vzdálenosti jádro zkouší přímou vzdálenost z vypnutí, deklarovaný cíl se dvěma páskami, 3TP v různých pořadích a uzavřené deklarované tratě. SC3 1.4.2 a 1.4.4 mají přednost tam, kde se tabulka možností liší od staršího metodického Annexu C 2.4.
- Rozporná poloha začátku rozjezdu vyžaduje posouzení stříbrné vzdálenosti i u opožděného fixu. Doložený čas rozjezdu zůstává použitelný pro kontrolu předletové deklarace.
- Při změně cílového fixu se mohou změnit orientace pásky a sektorů. Pro tuto geometrii se automaticky prověřuje omezený výběr fixů podle délky, srážek a dosažených zón. U 3TP se proměnlivý cíl zkouší v každém pořadí celé deklarace. Podmnožiny deklarovaných OB se zkoušejí s deklarovaným cílem. Pro zlatou vzdálenost, diamant na vzdálenost a diplom lze doplnit vlastní cílový fix. Hledání neřeší samostatný cíl se známou výškou místa dosednutí ani interpretaci záznamu pohonu. U delších vzdáleností se proto nevyvozuje celkové nesplnění ani nejvyšší možný stupeň diplomu.
- Pokud sousední ramena neurčují osu sektoru, lze použít válec s příslušnou srážkou. Geometrie s ramenem nulové délky zůstává v přehledu uvedena jako nepodporovaná varianta.
- Pro každou prokázanou pásku se ukládá nejlépe vycházející návazná kombinace startu a cíle. U průletu potvrzeného až za páskou je k dispozici také následný fix dokládající směr. Pro pásky a zóny se sousednost posuzuje v polohové stopě. Neplatnou časovou duplicitu lze překročit, pokud její čas spadá na jeden z krajních polohových fixů. Záznam v dalším, polohově nepokrytém čase ponechá průlet k posouzení. Původní indexy a řádky krajních fixů se uchovají. Přehled zpřístupňuje i silnější číselný kandidát, který čeká na doplnění kontinuity.
- Je-li v krajní sekundě průletu více různých fixů, výpočet prověří jejich kombinace. Pokud všechny dokládají průlet ve stejném časovém intervalu, správnou posloupnost a stejný výsledek výkonu, použije se nejméně příznivá hodnota podle SC3 4.3.4b. Pokud některá varianta mění průlet nebo dosažení základní podmínky, zobrazí se číselný výpočet s výhradou. U diplomu se zachová bezpečně doložený stupeň a výhrada se vztahuje k vyššímu stupni. Geometrický kandidát přes skutečnou polohovou mezeru zůstává k posouzení i při souvislé tlakové stopě.
- Přehled výkonů může porovnat také oba sousední intervaly kolem jedné rozporné sekundy. Pokud všechny její polohy mezi jednoznačnými sousedními skupinami dokládají správný průlet a stejný závěr, použije se nejméně příznivý výsledek. Každá možnost má vlastní dvojici krajních fixů a interpolaci. Start, otočné body i cíl v dotčeném úseku se posuzují se stejnou volbou polohy. Další doložené možnosti průletu se uloží k příslušnému důkaznímu bodu do `alternativeCrossings`. Opožděná kopie se přiřadí ke své doložené sekundě. Pokud má shodnou polohu a jinou hodnotu výšky použité pro průlet, jádro ji zahrne do porovnání krajních výsledků a uchová původní řádek. Při porovnání se kontrolují krajní fixy obou pásek a fixy potvrzující směr. Výhrada zůstane, pokud nová poloha zpochybní průlet, krajní výsledky leží na různých stranách hranice výkonu nebo použitou výšku nelze přiřadit k poloze či vyhodnotit.
- Opožděná poloha přiřaditelná ke stejné sekundě vstupuje do porovnání průletů stejně jako včasný fix. Vlastní poloha, výška a původní řádek se uchovají u každého průletu. Dokládají-li všechny varianty stejný výsledek, použije se nejméně příznivá hodnota i u běžného průletu jediným intervalem. Pokud poloha připadá mimo čas spojnice, samotné umístění jejího řádku uvnitř spojnice nevytvoří mezeru.
- Po půlnoci porovnává parser pokračování aktuální stopy s návaznou večerní a ranní posloupností, která může dokládat další přechod dne. Při hledání pokračování může přeskočit i opožděný fix z aktuálního dne. Diagnostika importu zachová původní řádky a označí nejednoznačný den fixu.
- Pokud má fix po nejednoznačném přechodu dvě možná data, přehled prověří i dřívější možnost. Platí to i po dalším přechodu přes půlnoc a pro fix vyřazený z hlavní osy kvůli pořadí, pokud jeho dřívější čas zasahuje do už zaznamenaného úseku. Výhrada se vztahuje na důkaz, který by tato možnost změnila. Shoda polohy a výšky použité pro daný důkaz s fixem už přiřazeným k téže sekundě další výhradu k dřívějšímu datu nepřidá. Časová osa a původní řádky z importu zůstávají zachovány.
- Při více nejednoznačných přechodech se dřívější možnosti zachovávají souběžně. U tlakového důkazu se hranice podporovaného rozsahu 15 000 m kontroluje uvnitř hodnoceného úseku i u všech fixů, jejichž výška vstupuje do interpolace pásky, včetně alternativ průletu. Kontrola rozsahu zahrne také tlak z opožděného záznamu, jehož sekunda v hlavní stopě chybí.
- U otočného bodu se opožděná rozporná poloha přiřaditelná k již doložené sekundě posuzuje stejně jako rozporný fix zaznamenaný včas. Dotčený fix a obě jeho sousední spojnice samy dosažení zóny nedokládají. Pokud opožděný záznam připadá na novou sekundu uvnitř spojnice, tato spojnice zůstane k posouzení. Jádro může použít jiný nezávislý fix nebo spojnici ve správném pořadí.
- Po výběru zón a průkazné posloupnosti se pro každý OB přednostně použije první platný fix v téže zóně, po kterém zůstává průkazná posloupnost až k cíli. Při chybějícím fixu nebo nedoložené návaznosti zůstane důkazem dřívější průnik přípustné spojnice podle SC3 2.4.2c. Možnost použít sektor a srážka za válec se posuzují podle zvolené posloupnosti.
- Výsledek uvádí konkrétní vydání dokumentů použitá ve výpočtu. Přepočítané hodnocení ukládá všechny nároky s důkazy a rozsahem do pole `performances`. Varianta pro Excel zůstává v původním poli `claims` pro kompatibilitu již uložených hodnocení a mapování v4-3.
