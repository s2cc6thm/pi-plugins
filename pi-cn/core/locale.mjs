export function resolveLocale(config = {}, env = process.env) {
	if (env.PI_CN === "off" || env.PI_CN === "0") return "en";
	if (config.locale === "en" || config.locale === "zh") return config.locale;
	if (config.enabled === false) return "en";
	return "zh";
}

export function withLocale(config = {}, locale) {
	const next = { ...config, locale };
	delete next.enabled;
	return next;
}
