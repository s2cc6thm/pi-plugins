import { mergeLocales, translate } from "./core.mjs";

export const SUPPORTED_LOCALES = ["zh"];
export const DEFAULT_LOCALE = "zh";

export function getLocale() {
	return "zh";
}

export function setLocale() {
	return "zh";
}

export function scope(namespace) {
	return (key, fallback) => translate(namespace, key, fallback);
}

export function registerLocalesFromDir(namespace, moduleUrl) {
	mergeLocales(namespace, moduleUrl);
}
