export interface Rates { base: string; rates: Record<string, number> }
export interface Answer { head: string; tail: string; answer: string }
export function lineAnswer(line: string, rates?: Rates | null): Answer | null
export function resultAt(line: string, rates?: Rates | null): number
export function answerRows(text: string, rates?: Rates | null): { end: number; text: string }[]
export function commitEdit(text: string, position: number, rates?: Rates | null): { start: number; end: number; text: string } | null
export function splitValueUnit(text: string, rates?: Rates | null): { value: number; unit: { symbol: string } } | null
