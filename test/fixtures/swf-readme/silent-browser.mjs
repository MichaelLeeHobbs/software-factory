// Stands in for a browser that starts and never answers. It ends by itself, so a failed test leaves no process behind.
setTimeout(() => {}, 10_000);
