import { describe, it, expect } from "vitest";
import {
  isGarbageLine,
  isBoilerplate,
  assessPageText,
  devanagariLooksBroken,
  filterAndAssessOcrParagraphs,
} from "@/lib/reader/quality";

describe("reader quality", () => {
  it("flags glyph soup, woodcut ornament hallucinations, and mixed-script OCR speckle noise", () => {
    expect(isGarbageLine("i = HE EE | v' : TEE egy. ih = el HE ; : 1 i SAR ii] ik LE el 2 | IEE : oN Fl 1 La He JR")).toBe(true);
    expect(isGarbageLine("WEDDILEK Re Bnenaage thai gy | WH = te iA i Fa WY \\ 5 I ea BH | FRANK V. | sd")).toBe(true);
    expect(isGarbageLine("TN RL) \" 7 | | 4 n= |B IE 1 HAUNTED\" | VILLA 1 Written by")).toBe(true);
    expect(isGarbageLine("| p - | . ही... i 3 : . = x 3 Ex ASE आ")).toBe(true);
    expect(isGarbageLine("= + ull) mw ही - L oy — =n")).toBe(true);
    expect(isGarbageLine("जा — os —- -y 1 नस =")).toBe(true);
    expect(isGarbageLine(". 1 --")).toBe(true);
    expect(isGarbageLine("1 4 h")).toBe(true);
    expect(isGarbageLine("2 os BE")).toBe(true);
    expect(isGarbageLine("ee")).toBe(true);
    expect(isGarbageLine("ee oe S48© € blah JerSaag hag ey. 0# Sid'6 “ €6 © cos we Es")).toBe(true);
    expect(isGarbageLine("hee ie")).toBe(true);
    expect(isGarbageLine("rae th a *e")).toBe(true);
    expect(isGarbageLine("oF 68 DaanSy gaa’")).toBe(true);
    expect(isGarbageLine('8". ¢ « Se ©')).toBe(true);
  });
  it("keeps real prose", () => {
    expect(isGarbageLine("The two boys walked slowly along the mountain trail, wondering where the gold had gone.")).toBe(false);
    expect(isGarbageLine("It was a bright cold day in April, and the clocks were striking thirteen.")).toBe(false);
    expect(isGarbageLine("सुदेश की बुआ की तबियत अचानक खराब होने की खबर मिलने पर वो उनके घर गए।")).toBe(false);
    expect(isGarbageLine("Part I")).toBe(false);
    expect(isGarbageLine("CHAPTER ONE")).toBe(false);
    expect(isGarbageLine("Table of Contents")).toBe(false);
  });
  it("flags gutenberg boilerplate", () => {
    expect(isBoilerplate("The Project Gutenberg EBook of Two Boy Gold Miners, by Frank V. Webster")).toBe(true);
    expect(isBoilerplate("www.gutenberg.org/license Title: Two Boy Gold Miners")).toBe(true);
    expect(isBoilerplate("Produced by Juliet Sutherland, Mary Meehan and the Online Distributed Proofreading Team")).toBe(true);
    expect(isBoilerplate("Chapter One: The Old Mine")).toBe(false);
  });
  it("detects broken hindi", () => {
    expect(devanagariLooksBroken("सदश क बआ क तबयत अचानक खराब हन क खबर मलन पर वो और उसक प उनका हाल जानन उनक घर गए")).toBe(true);
    expect(devanagariLooksBroken("सुदेश की बुआ की तबियत अचानक खराब होने की खबर मिलने पर वो और उसके पिता उनका हाल जानने उनके घर गए")).toBe(false);
  });
  it("page verdicts and corrupt hidden Tr=3 OCR rejection", () => {
    expect(assessPageText(["i = HE EE | v' : TEE egy.", "ih = el HE ; : 1 i SAR ii]", "WH = te iA i Fa WY", "5 I ea BH | FRANK V. | sd"]).unusable).toBe(true);
    expect(assessPageText(["| p - | . ही... i 3 : . = x 3 Ex ASE आ", ". 1 --", "= + ull) mw ही - L oy — =n", "जा — os —- -y 1 नस =", "1 4 h", "2 os BE"]).unusable).toBe(true);
    expect(assessPageText(["The two boys walked slowly along the trail.", "They had been searching for weeks without luck.", "Now the mountains rose before them."]).unusable).toBe(false);
    expect(assessPageText(["Normal line \uE001\uE002\uE003\uE004\uE005 more \uE006\uE007"]).reason).toBe("glyph-damage");

    // Archive.org hidden Tr=3 OCR layer with replacement chars or corrupt words must be flagged unusable
    expect(
      assessPageText(
        [
          "According to SQme scholars of the Indo-European languages, the Panchatantra is old.",
          "In cour\uFFFDe of time, travellers took these stories with them to Pei:sia and Arabia.",
          "An Arabic translation in the 8t_h century A.D. was lransl\uFFFDted into European languages.",
        ],
        { hasInvisibleOcrText: true, hasFullPageImage: true },
      ).unusable,
    ).toBe(true);
  });
  it("filterAndAssessOcrParagraphs strips low-confidence ornament noise and falls back on degraded scans", () => {
    const cleanWithOrnament = filterAndAssessOcrParagraphs([
      { text: "ee oe S48© € blah JerSaag hag ey. 0# Sid'6", confidence: 0.35 },
      { text: "Niet Seece Pig", confidence: 0.45 },
      { text: "INTRODUCTION", confidence: 0.94 },
      {
        text: "Doctor Muhlon's diary is one of the great historical documents of the early twentieth century.",
        confidence: 0.92,
      },
    ]);
    expect(cleanWithOrnament.usable).toBe(true);
    expect(cleanWithOrnament.paragraphs.map((p) => p.text)).toEqual([
      "INTRODUCTION",
      "Doctor Muhlon's diary is one of the great historical documents of the early twentieth century.",
    ]);

    const degradedScan = filterAndAssessOcrParagraphs([
      { text: "In cour\uFFFDe of time they went to Pei:sia in the 8t_h century towards th'e dose.", confidence: 0.61 },
      { text: "According to SQme accounts from ISlamic history.", confidence: 0.64 },
    ]);
    expect(degradedScan.usable).toBe(false);
  });
});
