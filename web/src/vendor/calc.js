// From JotDown (https://github.com/arpitjalan/omarchy-jotdown), Calc.js.
// MIT License.
// Logbook exports an ES module and leaves words after a sum alone.
//
// What a line of a note works out to: `67 miles to km` is 107.83 km,
// `195 USD to INR` is what the bank says today, and `2 + 12 * 3 =` is 38.
//
// Nothing here edits the note: the overlay draws the answer beside the line
// it belongs to, and commitEdit is the only function that returns an edit at
// all, for the Ctrl+= that asks for one. A conversion is answered on sight,
// bare arithmetic waits for an `=`, and why is argued at lineAnswer.
//
// Exchange rates are passed in rather than kept here, and every function
// that could need one takes them as its last argument. A rate table hidden
// in this file would be a table nothing can see changing: the overlay reads
// the answers through QML bindings, and a binding only re-runs when something
// it read has changed, so today's rates would land on screen at the next
// keystroke instead of the moment they arrived.
//
// No QML and no side effects, so the whole of it runs under `node`.

// -------------------------------------------------------------------- units

// [quantity, symbol, factor to the quantity's base, names, offset]
//
// One affine form covers every unit: base = value * factor + offset, which is
// a plain ratio wherever the offset is zero and still gets temperature right,
// where it is not. Plurals are not listed — a lookup that misses retries
// without a trailing "s" or "es" — so only irregular ones ("feet") appear.
var UNITS = [
  ["length", "mm", 0.001, ["mm", "millimeter", "millimetre"]],
  ["length", "cm", 0.01, ["cm", "centimeter", "centimetre"]],
  ["length", "m", 1, ["m", "meter", "metre"]],
  ["length", "km", 1000, ["km", "kilometer", "kilometre"]],
  ["length", "in", 0.0254, ["in", "inch", '"']],
  ["length", "ft", 0.3048, ["ft", "foot", "feet", "'"]],
  ["length", "yd", 0.9144, ["yd", "yard"]],
  ["length", "mi", 1609.344, ["mi", "mile"]],
  ["length", "nmi", 1852, ["nmi", "nautical mile"]],

  ["mass", "mg", 0.000001, ["mg", "milligram", "milligramme"]],
  ["mass", "g", 0.001, ["g", "gram", "gramme"]],
  ["mass", "kg", 1, ["kg", "kilo", "kilogram", "kilogramme"]],
  ["mass", "t", 1000, ["t", "tonne", "metric ton"]],
  ["mass", "oz", 0.028349523125, ["oz", "ounce"]],
  ["mass", "lb", 0.45359237, ["lb", "pound"]],
  ["mass", "st", 6.35029318, ["st", "stone"]],

  ["volume", "ml", 0.001, ["ml", "milliliter", "millilitre"]],
  ["volume", "cl", 0.01, ["cl", "centiliter", "centilitre"]],
  ["volume", "L", 1, ["l", "liter", "litre"]],
  ["volume", "m³", 1000, ["m3", "m³", "cubic meter", "cubic metre"]],
  ["volume", "tsp", 0.00492892159375, ["tsp", "teaspoon"]],
  ["volume", "tbsp", 0.01478676478125, ["tbsp", "tablespoon"]],
  ["volume", "fl oz", 0.0295735295625, ["fl oz", "floz", "fluid ounce"]],
  ["volume", "cup", 0.2365882365, ["cup"]],
  ["volume", "pt", 0.473176473, ["pt", "pint"]],
  ["volume", "qt", 0.946352946, ["qt", "quart"]],
  ["volume", "gal", 3.785411784, ["gal", "gallon"]],
  ["volume", "imp gal", 4.54609, ["imp gal", "impgal", "uk gal", "imperial gallon"]],
  ["volume", "imp pt", 0.56826125, ["imp pt", "imppt", "uk pt", "imperial pint"]],
  ["volume", "imp fl oz", 0.0284130625, ["imp fl oz", "impfloz", "uk fl oz"]],

  // The one quantity where zero is a choice rather than nothing, so the
  // offsets carry the work: °F is 5/9 of a degree, starting 160/9 below zero.
  ["temperature", "°C", 1, ["c", "°c", "celsius", "centigrade"], 0],
  ["temperature", "°F", 5 / 9, ["f", "°f", "fahrenheit"], -160 / 9],
  ["temperature", "K", 1, ["k", "kelvin"], -273.15],

  ["time", "ms", 0.001, ["ms", "millisecond"]],
  ["time", "s", 1, ["s", "sec", "second"]],
  ["time", "min", 60, ["min", "minute"]],
  ["time", "h", 3600, ["h", "hr", "hour"]],
  ["time", "d", 86400, ["d", "day"]],
  ["time", "wk", 604800, ["wk", "week"]],
  // A month is a twelfth of a Julian year and a year is 365.25 days, which is
  // the only way to give either a fixed length at all.
  ["time", "mo", 2629800, ["mo", "month"]],
  ["time", "yr", 31557600, ["yr", "year"]],

  // Decimal for the SI-prefixed names and binary for the IEC ones, so a
  // number never lands halfway between the two conventions.
  ["data", "bit", 0.125, ["bit"]],
  ["data", "B", 1, ["b", "byte"]],
  ["data", "kB", 1000, ["kb", "kilobyte"]],
  ["data", "MB", 1000000, ["mb", "megabyte"]],
  ["data", "GB", 1000000000, ["gb", "gigabyte"]],
  ["data", "TB", 1000000000000, ["tb", "terabyte"]],
  ["data", "KiB", 1024, ["kib", "kibibyte"]],
  ["data", "MiB", 1048576, ["mib", "mebibyte"]],
  ["data", "GiB", 1073741824, ["gib", "gibibyte"]],
  ["data", "TiB", 1099511627776, ["tib", "tebibyte"]],

  ["speed", "m/s", 1, ["m/s", "mps"]],
  ["speed", "km/h", 1 / 3.6, ["km/h", "kmh", "kph", "kmph"]],
  ["speed", "mph", 0.44704, ["mph", "mi/h"]],
  ["speed", "kn", 0.5144444444444445, ["kn", "kt", "knot"]],
  ["speed", "ft/s", 0.3048, ["ft/s", "fps"]],

  ["area", "m²", 1, ["m2", "m²", "sqm", "square meter", "square metre"]],
  ["area", "cm²", 0.0001, ["cm2", "cm²", "sqcm", "square centimeter"]],
  ["area", "km²", 1000000, ["km2", "km²", "sqkm", "square kilometer"]],
  ["area", "in²", 0.00064516, ["in2", "in²", "sqin", "square inch"]],
  ["area", "ft²", 0.09290304, ["ft2", "ft²", "sqft", "square foot", "square feet"]],
  ["area", "yd²", 0.83612736, ["yd2", "yd²", "sqyd", "square yard"]],
  ["area", "mi²", 2589988.110336, ["mi2", "mi²", "sqmi", "square mile"]],
  ["area", "ha", 10000, ["ha", "hectare"]],
  ["area", "acre", 4046.8564224, ["acre"]]
]

// Every name, and every name with its spaces taken out, so "fl oz" and
// "floz" are the same unit without either having to be written twice.
var INDEX = (function () {
  var index = {}

  function put(name, record) {
    if (name.length > 0 && !index.hasOwnProperty(name)) index[name] = record
  }

  for (var i = 0; i < UNITS.length; i++) {
    var row = UNITS[i]
    var record = {
      quantity: row[0],
      symbol: row[1],
      factor: row[2],
      offset: row.length > 4 ? row[4] : 0
    }

    for (var j = 0; j < row[3].length; j++) {
      var name = normalize(row[3][j])
      put(name, record)
      put(name.replace(/ /g, ""), record)
    }
  }

  return index
})()

// Every unit the table holds, for anything that wants to list them —
// EXAMPLES.md is generated from this, so the documentation cannot drift from
// what the calculator actually knows.
function unitList() {
  var out = []
  for (var i = 0; i < UNITS.length; i++) {
    out.push({ quantity: UNITS[i][0], symbol: UNITS[i][1], names: UNITS[i][3].slice(0) })
  }
  return out
}

// A caller's value as text, with null and undefined reading as "" rather
// than as "null". Markdown.js keeps its own copy: sharing it would need
// `.import`, which is a syntax error under node, and both files have to keep
// running there.
function asText(value) {
  return value === undefined || value === null ? "" : String(value)
}

function normalize(text) {
  return asText(text)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^ | $/g, "")
}

// A miss retries without a plural: "-s" first, since "miles" minus "es" is
// "mil", and only then "-es" for the words that need it ("inches").
//
// A measurement wins a name it shares with a currency, which costs the Cuban
// peso its code and keeps `1 cup to ml` meaning a cup. Heynote drops the same
// name for the same reason, and a notepad measures more often than it
// converts pesos.
function lookupUnit(name, rates) {
  var key = normalize(name)
  if (key.length === 0) return null

  var hit = INDEX[key] || INDEX[key.replace(/ /g, "")]
  if (hit) return hit
  if (/s$/.test(key)) hit = INDEX[key.slice(0, -1)]
  if (!hit && /es$/.test(key)) hit = INDEX[key.slice(0, -2)]
  return hit || currencyUnit(key, rates)
}

// Rates arrive from rates.sh as { base, date, rates: { INR: 94.49 } }, each
// one reading "this many of that for one of the base". One of the base is the
// quantity's base, so a rate of 94.49 rupees to the dollar makes one rupee
// 1/94.49 of it — which is a factor like any other, and converts through the
// same arithmetic as inches.
function currencyUnit(name, rates) {
  if (!rates || typeof rates !== "object") return null

  var table = rates.rates
  if (!table || typeof table !== "object") return null

  var code = String(name).toUpperCase()
  if (!/^[A-Z0-9]{2,8}$/.test(code)) return null

  var rate = table[code]
  if (typeof rate !== "number" || !isFinite(rate) || rate <= 0) return null

  return { quantity: "currency", symbol: code, factor: 1 / rate, offset: 0 }
}

function convert(value, fromUnit, toUnit) {
  if (!fromUnit || !toUnit) return null
  if (fromUnit.quantity !== toUnit.quantity) return null

  var base = value * fromUnit.factor + fromUnit.offset
  var out = (base - toUnit.offset) / toUnit.factor
  return isFinite(out) ? out : null
}

// --------------------------------------------------------------- arithmetic

var PRECEDENCE = { "+": 1, "-": 1, "*": 2, "/": 2, "%": 2, "u": 3, "^": 4 }
var RIGHT_ASSOCIATIVE = { "^": true }
// A digit-led number, or a leading dot. No thousands separators: "1,234" is
// twelve hundred to a reader in Chicago and one and a quarter to one in
// Cologne, and a notepad that guesses wrong is off by a thousand in the
// colour that says the number is current. A comma stops the scan instead,
// which leaves the line quiet.
var NUMBER = /^(\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/

// The one shorthand that is written instead of separators: "3k" is three
// thousand and "3m" three million, which is how a salary or a budget gets
// typed. A letter with a word after it is not a suffix — "3km" is still three
// kilometres — and the letters that are also units keep their units, because
// a value is split off its unit by reading the unit off the end first: "300k
// to c" finds kelvin on the tail and leaves 300 in front of it, and 3t is
// three tonnes for the same reason. The shorthand is what is left when
// nothing on the line claims the letter.
var SCALE = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }
var SUFFIX = /^([kmbt])(?![\w.])/i

// Anything that is not a number, an operator, a bracket or a space stops the
// scan dead: a line only counts as arithmetic if all of it is arithmetic.
function tokenize(text) {
  var source = asText(text)
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–—]/g, "-")

  var tokens = []
  var i = 0

  while (i < source.length) {
    var rest = source.slice(i)
    var char = source.charAt(i)

    if (/\s/.test(char)) {
      i += 1
    } else if (/[\d.]/.test(char)) {
      var match = rest.match(NUMBER)
      if (!match) return null

      var value = Number(match[0])
      if (!isFinite(value)) return null

      i += match[0].length

      var scale = rest.slice(match[0].length).match(SUFFIX)
      if (scale) {
        value *= SCALE[scale[1].toLowerCase()]
        i += 1
      }

      tokens.push(value)
    } else if ("+-*/%^()".indexOf(char) >= 0) {
      tokens.push(char)
      i += 1
    } else {
      return null
    }
  }

  return tokens
}

// Shunting-yard into RPN, then the RPN. Written out rather than handed to
// eval(), because a notepad is not a place to run whatever a line happens
// to say — and because a parser can decline, where eval() throws.
function evaluate(text) {
  var tokens = tokenize(text)
  if (!tokens || tokens.length === 0) return null

  var output = []
  var operators = []
  var expectValue = true

  for (var i = 0; i < tokens.length; i++) {
    var token = tokens[i]

    if (typeof token === "number") {
      if (!expectValue) return null
      output.push(token)
      expectValue = false
      continue
    }

    if (token === "(") {
      if (!expectValue) return null
      operators.push(token)
      continue
    }

    if (token === ")") {
      if (expectValue) return null
      while (operators.length > 0 && operators[operators.length - 1] !== "(") output.push(operators.pop())
      if (operators.length === 0) return null
      operators.pop()
      continue
    }

    var operator = token
    if (expectValue) {
      if (operator === "-") operator = "u"
      else if (operator === "+") continue
      else return null
    }

    // A prefix minus pops nothing. Everything already on the stack is still
    // waiting for the value it is about to make, and "^" in particular has to
    // stay put until its exponent has been emitted: popping it here reads
    // "2 ^ -2" as "(2 ^) -2" and answers 1 + 2 ^ -2 with -1 rather than 1.25.
    if (operator !== "u") {
      while (operators.length > 0) {
        var top = operators[operators.length - 1]
        if (top === "(") break
        if (PRECEDENCE[top] > PRECEDENCE[operator]
          || (PRECEDENCE[top] === PRECEDENCE[operator] && !RIGHT_ASSOCIATIVE[operator])) {
          output.push(operators.pop())
        } else {
          break
        }
      }
    }

    operators.push(operator)
    expectValue = true
  }

  if (expectValue) return null
  while (operators.length > 0) {
    var last = operators.pop()
    if (last === "(") return null
    output.push(last)
  }

  var stack = []
  for (var j = 0; j < output.length; j++) {
    var item = output[j]

    if (typeof item === "number") {
      stack.push(item)
    } else if (item === "u") {
      if (stack.length < 1) return null
      stack.push(-stack.pop())
    } else {
      if (stack.length < 2) return null
      var b = stack.pop()
      var a = stack.pop()
      if (item === "+") stack.push(a + b)
      else if (item === "-") stack.push(a - b)
      else if (item === "*") stack.push(a * b)
      else if (item === "/") stack.push(a / b)
      else if (item === "%") stack.push(a % b)
      else if (item === "^") stack.push(Math.pow(a, b))
      else return null
    }
  }

  if (stack.length !== 1 || !isFinite(stack[0])) return null
  return stack[0]
}

// ------------------------------------------------------------------ answers

// Two decimals is what a napkin gets, and enough significant digits below
// that for a small number to say anything at all. Trailing zeros come off, so
// a round answer reads as round: 1000 m, not 1000.00 m.
function formatNumber(value) {
  if (typeof value !== "number" || !isFinite(value)) return null

  var magnitude = Math.abs(value)
  if (magnitude === 0) return "0"
  if (magnitude >= 1e15 || magnitude < 1e-6) return trimZeros(value.toExponential(4))
  if (magnitude < 0.01) return trimZeros(value.toPrecision(4))
  return trimZeros(value.toFixed(2))
}

function trimZeros(text) {
  var exponent = text.indexOf("e")
  if (exponent >= 0) return trimZeros(text.slice(0, exponent)) + text.slice(exponent)
  if (text.indexOf(".") < 0) return text
  return text.replace(/0+$/, "").replace(/\.$/, "")
}

// A word limit alone still lets a long pasted token try every suffix.
// Include compact aliases, plural endings and eight-letter currency codes.
var MAX_UNIT_WORDS = 1
var MAX_UNIT_CHARS = 8
Object.keys(INDEX).forEach(function (name) {
  MAX_UNIT_WORDS = Math.max(MAX_UNIT_WORDS, name.split(" ").length)
  MAX_UNIT_CHARS = Math.max(MAX_UNIT_CHARS, name.replace(/ /g, "").length + 2)
})

function unitScanStart(text) {
  var words = 1
  var chars = 0
  for (var i = text.length - 1; i >= 0; i--) {
    if (text.charAt(i) === " ") words++
    else chars++
    if (words > MAX_UNIT_WORDS || chars > MAX_UNIT_CHARS) return i + 1
  }
  return 0
}

// "820 fl oz" -> 820 and fl oz. The split walks left to right and takes the
// first position where the tail is a unit we know, so the longest unit wins
// and "fl oz" is never read as "oz" with "fl" left over in the number.
function splitValueUnit(text, rates) {
  var source = asText(text).replace(/\s+/g, " ").trim()

  for (var i = unitScanStart(source); i < source.length; i++) {
    var unit = lookupUnit(source.slice(i), rates)
    if (!unit) continue

    var value = evaluate(source.slice(0, i))
    if (value === null) continue

    return { value: value, unit: unit }
  }

  return null
}

// The connector is read from the right: in "12 in in cm" the last "in" is the
// word and the first is the unit, and a split that does not resolve falls
// back to the one before it, which is what saves "5 ft in in".
function conversion(text, rates) {
  var words = normalize(text).split(" ")

  for (var i = words.length - 2; i >= 1; i--) {
    if (words[i] !== "to" && words[i] !== "in") continue
    if (words.length - i - 1 > MAX_UNIT_WORDS) continue

    var target = lookupUnit(words.slice(i + 1).join(" "), rates)
    if (!target) continue

    var source = splitValueUnit(words.slice(0, i).join(" "), rates)
    if (!source) continue

    var out = convert(source.value, source.unit, target)
    if (out === null) continue

    return formatNumber(out) + " " + target.symbol
  }

  return null
}

// ------------------------------------------------------------------- lines

// A list marker, exactly as Markdown.js reads one, so the two files agree
// about what a bullet is.
var MARKER = /^(\s*)([-*+]|\d{1,9}[.)])(\s)/

// What a written-in answer is joined to its question with, and so how far
// past the question the answer starts. lineAnswer writes it and resultAt
// looks for it, so neither can drift from the other.
var JOIN = " = "

function numberCount(text) {
  var tokens = tokenize(text)
  if (!tokens) return 0

  var count = 0
  for (var i = 0; i < tokens.length; i++) if (typeof tokens[i] === "number") count++
  return count
}

// A line as the writer sees it. The carriage return in front of a newline is
// part of the line ending rather than the line, which is how a note that has
// been past a Windows editor or a sync client arrives. Left on, it would sit
// inside the answered tail: a committed line would show its answer a second
// time in a badge, and Ctrl+= would quietly eat the byte on its way past.
function lineText(line) {
  return asText(line).replace(/\r$/, "")
}

// What a line works out to, and what it would read once the answer is
// written into it: `{ head, tail, answer }`, or null for a line that is not
// asking anything.
//
// Without an `=` only a conversion counts. A number, a unit, "to", a unit is
// not something anyone types by accident, where bare arithmetic is: a date,
// a score, a time range and a phone number are all subtraction if you squint,
// and none of them wants an answer beside it. Writing the `=` is how you ask
// for one.
function lineAnswer(line, rates) {
  var text = lineText(line)
  var sign = text.indexOf("=")
  var expression = sign < 0 ? text : text.slice(0, sign)

  var head = expression.replace(/\s+$/, "")
  if (head.length === 0) return null

  // The same bullet Markdown.js draws as a marker, taken off before the sum
  // is read: a "- 5 kg to lb" item is five kilos in a list, not minus five.
  var asked = expression.replace(MARKER, "")

  // A conversion first, then plain arithmetic — and arithmetic only once an
  // `=` has been written and two numbers have been put together, so "- 5" in
  // a list and "42" on its own are not sums waiting for an answer.
  var value = conversion(asked, rates)
  if (value === null && sign >= 0 && numberCount(asked) >= 2) value = formatNumber(evaluate(asked))
  if (value === null) return null

  // Tab can replace an old answer. Anything else after the = belongs to the writer.
  if (sign >= 0) {
    var tail = text.slice(sign + 1).trim()
    var unit = value.slice(value.split(" ")[0].length)
    if (unit && tail.endsWith(unit)) tail = tail.slice(0, -unit.length)
    var digits = tail.replace(/^[+-]/, "")
    if (tail && (digits.match(NUMBER) || [])[0] !== digits) return null
  }

  return { head: head, tail: JOIN + value, answer: value }
}

// Whether the line already says what the calculator would write into it.
// Trailing whitespace is not a different answer: a space typed after
// committing should not bring a badge back beside the answer already there.
function isAnswered(line, written) {
  return lineText(line).slice(written.head.length).replace(/\s+$/, "") === written.tail
}

// Where the answer starts, for the styling overlay to colour — and -1 unless
// the line reads exactly as the calculator would write it. A stale answer, or
// one typed by hand, stays the colour of the text around it: the colour is a
// claim that the number is current, so it is earned on every keystroke.
function resultAt(line, rates) {
  // Only a line that has been written into can have an answer to colour, and
  // it says JOIN where the answer starts. One indexOf spares a note full of
  // prose a walk through the unit table for every line of it, on a binding
  // that re-runs on every keystroke.
  var text = lineText(line)
  if (text.indexOf(JOIN) < 0) return -1

  var written = lineAnswer(text, rates)
  if (!written || !isAnswered(text, written)) return -1
  return written.head.length + JOIN.length
}

// The answers to show beside the note, one per line that works out to
// something and does not already say so: `{ end, text }`, where `end` is the
// offset of the end of that line in the whole note, which is where the
// editor's own layout is asked to put the badge.
//
// Nothing here touches the note. The answer is drawn next to the line rather
// than written into it, so a notepad full of half-typed thoughts is never
// edited by something the writer did not ask for.
function answerRows(text, rates) {
  var lines = asText(text).split("\n")
  var rows = []
  var offset = 0

  for (var i = 0; i < lines.length; i++) {
    var line = lineText(lines[i])
    var written = lineAnswer(line, rates)
    if (written && !isAnswered(line, written)) rows.push({ end: offset + line.length, text: written.answer })
    offset += lines[i].length + 1
  }

  return rows
}

function lineBounds(text, position) {
  // lastIndexOf clamps a negative fromIndex to 0 rather than searching
  // nothing, so a cursor at 0 would find a newline sitting at 0 and report
  // the second line's start. The first line begins at 0 by definition.
  var start = position > 0 ? text.lastIndexOf("\n", position - 1) + 1 : 0
  var end = text.indexOf("\n", position)
  if (end < 0) end = text.length
  if (end > start && text.charAt(end - 1) === "\r") end -= 1
  return { start: start, end: end }
}

// The edit that writes the answer beside the cursor's line into the line
// itself, or null when there is nothing to write or it is written already.
// Only the tail is replaced, never the whole line, so one undo takes the
// answer back off and leaves the question standing.
function commitEdit(text, position, rates) {
  var source = asText(text)
  var cursor = Math.max(0, Math.min(source.length, position))
  var bounds = lineBounds(source, cursor)
  var line = source.slice(bounds.start, bounds.end)

  var written = lineAnswer(line, rates)
  if (!written || isAnswered(line, written)) return null

  return {
    start: bounds.start + written.head.length,
    end: bounds.end,
    text: written.tail
  }
}

export { answerRows, commitEdit, conversion, convert, currencyUnit, evaluate, formatNumber, unitList, lineAnswer, lookupUnit, resultAt, splitValueUnit }
