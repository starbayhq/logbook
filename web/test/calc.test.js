// From JotDown's tests/check-calc.js, with checks for words after a sum.
// Copyright (c) 2026 Arpit Jalan. MIT License.
import assert from "node:assert/strict"
import * as calc from "../src/vendor/calc.js"
const RATES = { base: "USD", rates: { USD: 1, INR: 88.5, EUR: 0.92, USDT: 1, ABCDEFGH: 2 } }

function expectSplit(text, value, symbol, rates) {
  const split = calc.splitValueUnit(text, rates)
  assert.ok(split, text)
  assert.equal(split.value, value, text)
  assert.equal(split.unit.symbol, symbol, text)
}

function expectNoSplit(text, rates) {
  assert.equal(calc.splitValueUnit(text, rates), null, text)
}

function expectAnswer(line, answer, rates) {
  assert.equal(calc.lineAnswer(line, rates)?.answer, answer, line)
}

function expectQuiet(line, rates) {
  assert.equal(calc.lineAnswer(line, rates), null, line)
}

expectSplit("78cm", 78, "cm")
expectSplit("5days", 5, "d")
expectSplit("12inches", 12, "in")
expectSplit("5 floz", 5, "fl oz")
expectSplit("5fl oz", 5, "fl oz")
expectSplit("100 squarecentimeters", 100, "cm²")
expectSplit("5 fl  oz", 5, "fl oz")
expectSplit("5  kg", 5, "kg")
expectSplit("5    kg", 5, "kg")
expectSplit("100 square  centimeters", 100, "cm²")
expectSplit("5 square  centimeteres", 5, "cm²")
expectSplit("5 millimeters", 5, "mm")
expectSplit("5 millimetres", 5, "mm")
expectSplit("(2 + 3) miles", 5, "mi")
expectSplit("1+2+3miles", 6, "mi")
expectSplit("1e3m", 1000, "m")
expectSplit(".5kg", 0.5, "kg")
expectSplit("20°c", 20, "°C")
expectSplit("5'", 5, "ft")
expectSplit('6"', 6, "in")
expectSplit("5 kg  ", 5, "kg")
expectSplit("5 kg" + "\t".repeat(20), 5, "kg")
expectSplit("1" + "0".repeat(80) + "cm", 1e80, "cm")
expectSplit("1" + "0".repeat(80) + " cm", 1e80, "cm")

var expr = []
for (var n = 1; n <= 200; n++) expr.push(String(n))
expectSplit(expr.join("+") + " miles", 20100, "mi")
expectSplit(expr.join(" + ") + " miles", 20100, "mi")

expectSplit("195 usd", 195, "USD", RATES)
expectSplit("195usd", 195, "USD", RATES)
expectSplit("195USDT", 195, "USDT", RATES)
expectSplit("1ABCDEFGH", 1, "ABCDEFGH", RATES)
expectNoSplit("1ABCDEFGHI", RATES)
expectNoSplit("aaaaaaaa cm")
expectNoSplit("a".repeat(64))
expectNoSplit("a".repeat(16384))

expectAnswer("78cm to ft", "2.56 ft")
expectAnswer("5 fl  oz to ml", "147.87 ml")
expectAnswer("5 fl   oz to ml", "147.87 ml")
expectAnswer("100 square  centimeters to sqm", "0.01 m²")
expectAnswer("(2 + 3) miles to km", "8.05 km")
expectAnswer("195 usd to inr", "17257.5 INR", RATES)
expectAnswer("1ABCDEFGH to usd", "0.5 USD", RATES)
expectQuiet("a".repeat(16384) + " in days")
expectQuiet("a".repeat(16384) + " in days", RATES)
expectQuiet("aaaaaaaa cm to m")

// A previous answer can be brought up to date. Nothing else after the = is the calculator's to replace.
for (const line of ["- 2 + 2 = 4 chairs already booked", "5 kg to lb = 11.02 lb on Monday", "1 + 2 = 3 + 4"]) {
  expectQuiet(line)
  assert.equal(calc.commitEdit(line, line.length), null)
}
assert.equal(calc.commitEdit("2 + 2 = 3", 0).text, " = 4")
assert.equal(calc.commitEdit("5 kg to lb = 2 lb", 0).text, " = 11.02 lb")

// A miss consults the currency table once per candidate. Count lookups
// so this tests the bound on work without relying on a particular CPU.
function scanCount(length) {
  let calls = 0
  const rates = { get rates() { calls++; return RATES.rates } }
  expectQuiet("a".repeat(length) + " in days", rates)
  return calls
}

const shortScan = scanCount(64)
assert.ok(shortScan > 0 && shortScan < 64)
assert.equal(scanCount(16384), shortScan)
console.log("Calc.js checks passed")
