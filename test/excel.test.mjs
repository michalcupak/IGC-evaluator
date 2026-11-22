import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { exportPrototypeWorkbook } from "../dist/excel-export.js";
import { igcLineCapacity, readBundledTemplate, validateRelease } from "../dist/excel-template.js";
import { routeDistancesWgs84 } from "../dist/geodesy.js";
import { importIgc } from "../dist/igc.js";

const read = (path) => readFile(new URL("../" + path, import.meta.url));
const model = JSON.parse((await read("fixtures/expected-559vfap1.json")).toString("utf8"));
const calibrationFixture = JSON.parse((await read("fixtures/calibration-FAP-2023.json")).toString("utf8"));
const original = await read("references/excel/template-v4-3.xlsx");
const { bytes: bundled, release } = await readBundledTemplate();
const pristine = unzipSync(original);
const flight = await importIgc(await read(model.sources.igc));
const sourceLines = Buffer.from(flight.originalBytes).toString("latin1").replace(/\r\n$/, "").split(/\r\n/);
const fixAt = (time) => flight.fixes.find((fix) => fix.time?.clockUtc === time).index;
const crossings = new Map([
  [13, model.independently_detected.start_crossing_after_reference_release],
  [38, model.independently_detected.first_finish_crossing_after_both_turnpoints],
]);
const events = new Map(model.reference_selections.events.map(({ time, time_cell }) => {
  const row = Number(time_cell.slice("Casy!C".length));
  const crossing = crossings.get(row);
  return [row, {
    fixIndex: fixAt(time),
    crossing: crossing && {
      beforeFixIndex: fixAt(crossing.before_fix), afterFixIndex: fixAt(crossing.after_fix), fraction: crossing.fraction,
    },
  }];
}));
const courseDistanceM = routeDistancesWgs84(flight.originalDeclaration.route.map(({ coordinates }) => coordinates)).totalM;
const input = { flight, events, courseDistanceM };
const calibration = ConfirmedCalibration.fromVerifiedJson(calibrationFixture, { id: "FAP-2023", revision: 1 });
const raw = await exportPrototypeWorkbook(input);
const calibrated = await exportPrototypeWorkbook({
  ...input, heightSelection: { heightCorrectionMode: "pressure_calibrated", calibration },
});

const rows = [3, 8, 13, 18, 23, 28, 33, 38, 43, 48, 53];
const sheetPath = (n) => "xl/worksheets/sheet" + n + ".xml";
const cellMatch = /<c( [^>]*?)(?:\/>|>(.*?)<\/c>)/gs;
const xml = (parts, path) => strFromU8(parts[path]);
const attr = (markup, name) => new RegExp(" " + name + '="([^"]*)"').exec(markup)?.[1];
const formula = (cell) => cell?.body.match(/<f(?= |>|\/)(?:[^>]*?\/>|[^>]*>.*?<\/f>)/s)?.[0];
const value = (cell) => cell?.body.match(/<v>([^<]*)<\/v>/)?.[1];
const text = (cell) => cell.body.match(/<t(?: [^>]*)?>([^<]*)<\/t>/)?.[1]
  ?.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
  .replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

function cells(part) {
  return new Map([...part.matchAll(cellMatch)].map(([whole, attrs, body]) =>
    [attr(attrs, "r"), { whole, attrs, body: body ?? "" }]));
}

function allowedCells(sheet, usesRaw) {
  switch (sheet) {
    case 2: return new Set([...model.reference_selections.events.map(({ time_cell }) => time_cell.split("!")[1]),
      ...(usesRaw ? rows : [13, 38]).map((row) => "L" + row)]);
    case 3: return new Set(Array.from({ length: 10 }, (_, i) => ["A", "B", "C"].map(c => c + (i + 4))).flat());
    case 4: return new Set(["K8", "K9"]);
    case 9: return new Set(["C2", "C3", "B28", "B29", "B30", "B34"]);
    default: return new Set();
  }
}

test("build přibaluje přesné bajty v4-3 a ověřuje hash i mapování", async () => {
  assert.deepEqual(bundled, original);
  assert.equal(release.appVersion, JSON.parse((await read("package.json")).toString()).version);
  assert.deepEqual(release, {
    appVersion: release.appVersion,
    templateId: "vyhodnocovacia-tabulka",
    templateVersion: "v4-3",
    templateSha256: "468aa43387907accafe3a3b16d633b162dd5cf90de27afcbf061d77e4d30e0cf",
    exportMappingVersion: "v4-3-4",
  });
  await assert.rejects(validateRelease(bundled, { ...release, exportMappingVersion: "v4-3-3" }), /mapování/);
  const corrupt = Buffer.from(bundled);
  corrupt[0] ^= 1;
  await assert.rejects(validateRelease(corrupt, release), /SHA-256/);
});

for (const [mode, output] of [["pressure_raw", raw], ["pressure_calibrated", calibrated]]) {
  test("OOXML zachovává sešit mimo povolené vstupy a cache v " + mode, () => {
    const archive = unzipSync(output.workbook);
    const metadataParts = ["[Content_Types].xml", "xl/workbook.xml", "xl/_rels/workbook.xml.rels",
      "xl/sharedStrings.xml", "xl/charts/chart1.xml"];
    const workbookParts = Object.keys(pristine).filter((path) => path !== "xl/calcChain.xml");
    assert.deepEqual(Object.keys(archive).sort(), workbookParts.sort());
    for (const path of workbookParts) {
      if (metadataParts.includes(path) || /^xl\/worksheets\/sheet\d+\.xml$/.test(path)) continue;
      assert.deepEqual(archive[path], pristine[path], path);
    }
    for (const path of metadataParts) {
      const before = xml(pristine, path);
      const after = xml(archive, path);
      if (path.includes("chart")) {
        assert.equal(after, before.replace(/<c:numCache>[\s\S]*?<\/c:numCache>/g, ""));
      } else if (path.endsWith("workbook.xml")) {
        assert.match(after, /<calcPr[^>]* fullCalcOnLoad="1" forceFullCalc="1"\/>/);
        assert.equal(after.replace(' fullCalcOnLoad="1" forceFullCalc="1"', ""), before);
      } else if (path.endsWith("sharedStrings.xml")) {
        assert.equal(after.replace(/ count="\d+"/, ""), before.replace(/ count="\d+"/, ""));
        const used = Object.keys(archive).filter((part) => /^xl\/worksheets\/sheet\d+\.xml$/.test(part))
          .reduce((sum, part) => sum + [...xml(archive, part).matchAll(/<c [^>]* t="s"/g)].length, 0);
        assert.equal(Number(attr(after, "count")), used);
      } else {
        assert.equal(after, before.replace(/<(?:Relationship|Override)\b[^>]*calcChain\.xml[^>]*\/>/g, ""));
      }
    }

    const igc = xml(archive, sheetPath(1));
    assert.match(igc, /<col min="2" max="2"[^>]* style="8"/);
    const exportedIgc = cells(igc);
    const originalIgc = cells(xml(pristine, sheetPath(1)));
    assert.equal(sourceLines.length, flight.lineCount);
    for (const [index, line] of sourceLines.entries()) {
      const row = index + 1;
      const cell = exportedIgc.get("B" + row);
      assert.equal(attr(cell.attrs, "t"), "inlineStr");
      assert.equal(attr(cell.attrs, "s"), index === 0 ? "21" : undefined);
      assert.equal(text(cell), line);
      assert.equal(exportedIgc.get("A" + row).body, formula(originalIgc.get("A" + row)));
      assert.equal(attr(exportedIgc.get("A" + row).attrs, "t"), undefined);
    }
    assert.equal(exportedIgc.has("B" + (sourceLines.length + 1)), false);
    const withoutLineInputs = igc
      .replace(/<c r="B(\d+)"[^>]*>.*?<\/c>/gs, (_, row) => row === "1" ? '<c r="B1" s="21"/>' : "")
      .replace(/<c r="(A\d+)">.*?<\/c>/gs, (_, address) => originalIgc.get(address).whole)
      .replace(/ spans="\d+:\d+"/g, "");
    assert.equal(withoutLineInputs, xml(pristine, sheetPath(1)).replace(/ spans="\d+:\d+"/g, ""));

    for (let sheet = 2; sheet <= 11; sheet++) {
      const beforeXml = xml(pristine, sheetPath(sheet));
      const afterXml = xml(archive, sheetPath(sheet));
      assert.equal(afterXml.replace(cellMatch, ""), beforeXml.replace(cellMatch, ""), "struktura listu " + sheet);
      const before = cells(beforeXml);
      const after = cells(afterXml);
      assert.deepEqual([...after.keys()], [...before.keys()]);
      const allowed = allowedCells(sheet, mode === "pressure_raw");
      for (const [address, oldCell] of before) {
        const cell = after.get(address);
        if (cell.whole === oldCell.whole) continue;
        const stripType = (attrs) => attrs.replace(/ t="[^"]*"/, "");
        assert.equal(stripType(cell.attrs), stripType(oldCell.attrs), "styl buňky " + address);
        if (allowed.has(address)) continue;
        assert.ok(formula(oldCell) && value(oldCell) !== undefined, "nepovolená změna v listu " + sheet + ", " + address);
        assert.equal(formula(cell), formula(oldCell));
        assert.equal(cell.body, oldCell.body.replace(/<v>[^<]*<\/v>/, ""));
        assert.equal(attr(cell.attrs, "t"), undefined);
      }
    }
    assert.equal(cells(xml(archive, sheetPath(4))).get("F17").whole, cells(xml(pristine, sheetPath(4))).get("F17").whole);
    assert.equal(cells(xml(archive, sheetPath(5))).get("C4").whole, cells(xml(pristine, sheetPath(5))).get("C4").whole);
    const print = cells(xml(archive, sheetPath(10)));
    const originalPrint = cells(xml(pristine, sheetPath(10)));
    for (const address of ["H1", "A49", "A51", "J52"]) assert.equal(value(print.get(address)), undefined);
    for (const address of ["A52", "A53", "A54"]) assert.equal(print.get(address).whole, originalPrint.get(address).whole);
  });
}

function near(actual, expected, tolerance = 1e-6) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, actual + " ≈ " + expected);
}

test("raw a calibrated respektují výjimky ve sloupci L a význam interpolovaných průletů", () => {
  for (const output of [raw, calibrated]) {
    const report = output.report;
    const archive = unzipSync(output.workbook);
    const times = cells(xml(archive, sheetPath(2)));
    const inputPairs = cells(xml(archive, sheetPath(3)));
    const fields = cells(xml(archive, sheetPath(9)));
    const usesRaw = report.heightCorrectionMode === "pressure_raw";
    assert.equal(report.templateSha256, release.templateSha256);
    assert.equal(report.exportMappingVersion, release.exportMappingVersion);
    assert.equal(report.igcSha256, model.sources.igc_sha256);
    assert.equal(report.recalculation, "required");
    assert.deepEqual(report.heightWrites.map(({ cell }) => cell), (usesRaw ? rows : [13, 38]).map((r) => "Casy!L" + r));
    assert.match(text(fields.get("C3")), usesRaw ? /BEZ KALIBRAČNÍ KOREKCE/ : /KALIBROVANÉ TLAKOVÉ VÝŠKY/);
    assert.match(text(fields.get("B34")), /09:04:14,34 a 15:15:05,43 UTC.*08:59:18 je ruční volba/);
    if (usesRaw) {
      assert.equal(report.heightRepresentation, "raw_direct");
      assert.equal(report.appliedCalibrationRef, null);
      assert.equal(fields.get("B28").body, "");
      assert.match(text(fields.get("B34")), /bez korekce.*„kor.“/);
    } else {
      assert.equal(report.appliedCalibrationRef.sourceSha256, calibrationFixture.source_sha256);
      assert.deepEqual(report.calibrationPairIndexes, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      assert.equal(calibration.rows.length, 12);
    }
    for (let i = 0; i < 10; i++) {
      for (const [col, key] of [["A", "indicated"], ["C", "etalon"]]) {
        const cell = inputPairs.get(col + (i + 4));
        if (usesRaw) assert.equal(cell.body, "");
        else assert.equal(Number(value(cell)), calibrationFixture.rows[i][key]);
      }
      assert.equal(inputPairs.get("B" + (i + 4)).body, "");
    }
    for (const event of model.reference_selections.events) {
      const row = Number(event.time_cell.split("!C")[1]);
      const [h, m, s] = event.time.split(":").map(Number);
      near(Number(value(times.get("C" + row))) * 86400, h * 3600 + m * 60 + s);
      const crossing = crossings.get(row);
      const expectedHeight = crossing
        ? crossing[usesRaw ? "pressure_m" : "calibrated_m"]
        : event[usesRaw ? "pressure_m" : "calibrated_m"];
      near(report.events[row].heightM, expectedHeight);
      if (usesRaw || crossing) near(Number(value(times.get("L" + row))), expectedHeight);
      else assert.equal(formula(times.get("L" + row)), "<f>Kalib.krivka!W" + row + "</f>");
      if (crossing) {
        assert.equal(report.events[row].representative.timeUtc, event.time);
        assert.equal(report.events[row].crossing.before.lineNumber, crossing.before_igc_line);
        assert.equal(report.events[row].crossing.after.lineNumber, crossing.after_igc_line);
        near(report.events[row].crossing.secondsOfDay, crossing.seconds_since_utc_midnight);
      }
    }
    for (const row of [28, 33]) {
      assert.equal(times.get("C" + row).body, "");
      if (usesRaw) assert.equal(times.get("L" + row).body, "");
      else assert.ok(formula(times.get("L" + row)));
    }
    assert.ok(report.heightWrites.every(({ originalFormula, cell }) => originalFormula === "Kalib.krivka!W" + cell.slice(6)));
    const summary = cells(xml(archive, sheetPath(4)));
    const printedDistance = cells(xml(archive, sheetPath(10))).get("U25");
    near(Number(value(summary.get("K8"))), model.declared_distances.sum_km, 0.00001);
    assert.equal(report.correctedDistanceM, null);
    assert.equal(attr(summary.get("K9").attrs, "t"), "inlineStr");
    assert.equal(text(summary.get("K9")), "—");
    assert.equal(formula(printedDistance), "<f>Vyhodnoceni!K9</f>");
    assert.equal(value(printedDistance), undefined);
  }
});

const syntheticRows = [
  "ALXVFAP", "HFDTE090525", "HFFTYFRTYPE:LXNAV,LX9050PF",
  "B1000004914450N01633650EA-004200000", "B1000014914450N01633650EA0000000000",
  "B1000024914450N01633650EA0001100000", "LZKOUSKA & < > _x000D_x000D_", "=1+1",
];
const syntheticEvents = new Map([
  [3, { fixIndex: 0 }], [8, { fixIndex: 1 }], [18, { fixIndex: 2 }], [23, { fixIndex: 1 }],
  [13, { fixIndex: 0, crossing: { beforeFixIndex: 0, afterFixIndex: 1, fraction: 0.5 } }],
  [38, { fixIndex: 2, crossing: { beforeFixIndex: 1, afterFixIndex: 2, fraction: 0.5 } }],
  [43, { fixIndex: 2 }], [48, { fixIndex: 0 }], [53, { fixIndex: 2 }],
]);
const parse = (input) => importIgc(Buffer.from(input.join("\r\n"), "latin1"));

test("další export z čisté šablony zachová zápornou výšku, nulu a doslovný text", async () => {
  const secondFlight = await parse(syntheticRows);
  const output = await exportPrototypeWorkbook({ flight: secondFlight, events: syntheticEvents, courseDistanceM: 123 });
  const archive = unzipSync(output.workbook);
  const igc = cells(xml(archive, sheetPath(1)));
  const times = cells(xml(archive, sheetPath(2)));
  assert.equal(text(igc.get("B1")), "ALXVFAP");
  assert.equal(text(igc.get("B7")), syntheticRows[6]);
  assert.equal(text(igc.get("B8")), "=1+1");
  assert.equal(formula(igc.get("B8")), undefined);
  assert.equal(igc.has("B9"), false);
  assert.equal(value(times.get("L3")), "-42");
  assert.equal(value(times.get("L8")), "0");
  assert.equal(value(times.get("L13")), "-21");
  assert.equal(value(times.get("L38")), "5.5");
  assert.equal(output.report.heightGainM, 53);
  assert.equal(output.report.heightLossM, -26.5);
  assert.equal(output.report.igcSha256, secondFlight.sha256);
  assert.equal(output.report.appliedCalibrationRef, null);
});

test("nulová výška průletu je v tiskové poznámce odlišená od výšky fixu", async () => {
  const zeroFlight = await parse(syntheticRows.map((line) => line
    .replace("A-0042", "A-0020").replace("A00000", "A00020").replace("A00011", "A-0020")));
  const zeroEvents = new Map(syntheticEvents).set(38, { ...syntheticEvents.get(38), fixIndex: 1 });
  const output = await exportPrototypeWorkbook({ flight: zeroFlight, events: zeroEvents, courseDistanceM: 123 });
  const archive = unzipSync(output.workbook);
  const times = cells(xml(archive, sheetPath(2)));
  for (const row of [13, 38]) {
    assert.equal(output.report.events[row].heightM, 0);
    assert.equal(value(times.get("L" + row)), "0");
  }
  const note = text(cells(xml(archive, sheetPath(9))).get("B34"));
  assert.match(note, /Výška průletu VBT 0 m \(fix -20 m QNE\), KBT 0 m \(fix 20 m QNE\)/);
  const printedNote = cells(xml(archive, sheetPath(10))).get("A49");
  assert.equal(formula(printedNote), "<f>Údaje!B34</f>");
  assert.equal(value(printedNote), undefined);
});

test("nejednoznačný klíč a překročení kapacity zastaví pouze export", async () => {
  const duplicate = await parse([...syntheticRows, syntheticRows[3]]);
  const caseInsensitiveDuplicate = await parse([...syntheticRows.slice(0, 3),
    "b" + syntheticRows[3].slice(1), ...syntheticRows.slice(3)]);
  const overCapacity = await parse([...syntheticRows, ...Array(igcLineCapacity - syntheticRows.length + 1).fill("L")]);
  assert.equal(duplicate.fixes.length, 4);
  assert.equal(caseInsensitiveDuplicate.fixes.length, 3);
  assert.equal(overCapacity.lineCount, igcLineCapacity + 1);
  await assert.rejects(exportPrototypeWorkbook({ flight: duplicate, events: syntheticEvents, courseDistanceM: 123 }), /B100000/);
  await assert.rejects(exportPrototypeWorkbook({ flight: caseInsensitiveDuplicate, events: syntheticEvents, courseDistanceM: 123 }), /B100000/);
  await assert.rejects(exportPrototypeWorkbook({ flight: overCapacity, events: syntheticEvents, courseDistanceM: 123 }), /60 961/);
});

test("půlnoční klíč by vyplnil nevyužité OB, proto export selže v obou režimech", async () => {
  const midnightFlight = await parse(syntheticRows.map((line) => line.replace(/^B10/, "B00")));
  assert.equal(midnightFlight.fixes[0].time.clockUtc, "00:00:00");
  const midnightInput = { flight: midnightFlight, events: syntheticEvents, courseDistanceM: 123 };
  await assert.rejects(exportPrototypeWorkbook(midnightInput), /B000000.*OB3 a OB4/);
  await assert.rejects(exportPrototypeWorkbook({
    ...midnightInput, heightSelection: { heightCorrectionMode: "pressure_calibrated", calibration },
  }), /B000000.*OB3 a OB4/);
});

test("v4-3 odmítne fix v prvním kalibračním úseku s nenulovým etalonem", async () => {
  const rows = calibrationFixture.rows.map(({ indicated, etalon }, index) => ({
    indicated, etalon: index === 0 ? 50 : etalon,
  }));
  const raisedEtalon = ConfirmedCalibration.fromVerifiedJson({ ...calibrationFixture, rows }, {
    id: "synthetic-raised-etalon", revision: 1,
  });
  const heightSelection = { heightCorrectionMode: "pressure_calibrated", calibration: raisedEtalon };
  const lowFlight = await parse(syntheticRows.map((line) => line.replace("A-0042", "A00100")));
  near(raisedEtalon.calibrate(100), 140.7258064516129);
  await assert.rejects(exportPrototypeWorkbook({
    flight: lowFlight, events: syntheticEvents, courseDistanceM: 123, heightSelection,
  }), /první úsek kalibrace používá pevný etalon 0 m/);

  const flightAtSecondKnot = await parse(syntheticRows.map((line) => line
    .replace("A-0042", "A00496").replace("A00000", "A00600").replace("A00011", "A00700")));
  const output = await exportPrototypeWorkbook({
    flight: flightAtSecondKnot, events: syntheticEvents, courseDistanceM: 123, heightSelection,
  });
  assert.equal(output.report.events[3].heightM, 500);

  const pairedEvents = new Map([...syntheticEvents].map(([row, event]) => [row, { ...event, fixIndex: 1 }]));
  for (const [before, after, time] of [
    ["00100", "00700", "10:00:00"],
    ["00700", "00100", "10:00:02"],
  ]) {
    const pairedFlight = await parse(syntheticRows.map((line) => line
      .replace("A-0042", "A" + before).replace("A00000", "A00496").replace("A00011", "A" + after)));
    await assert.rejects(exportPrototypeWorkbook({
      flight: pairedFlight, events: pairedEvents, courseDistanceM: 123, heightSelection,
    }), { message: "Šablona v4-3 pro první úsek kalibrace používá pevný etalon 0 m. " +
      "Fix v " + time + " UTC tento úsek potřebuje." });
  }
});

test("úplná kalibrace v jádru pokrývá i výšku mimo deset řádků šablony", async () => {
  const highFlight = await parse(syntheticRows.map((row) => row.replace("-0042", "00001").replace("A00011", "A07500")));
  assert.equal(highFlight.fixes.at(-1).pressureM, 7500);
  assert.ok(calibration.calibrate(7500) > 7500);
  await assert.rejects(exportPrototypeWorkbook({
    flight: highFlight, events: syntheticEvents, courseDistanceM: 123,
    heightSelection: { heightCorrectionMode: "pressure_calibrated", calibration },
  }), /deset řádků kalibrace/);
});
