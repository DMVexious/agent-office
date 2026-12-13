export const log = (tag) => (...a) => console.log(new Date().toISOString().slice(11, 19), `[${tag}]`, ...a);
