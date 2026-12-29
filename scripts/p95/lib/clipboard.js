// Clipboard helpers shared by the Obsidian harnesses.
// Older Electron versions expose readHTML/readImage; newer ones use ClipboardItems.
(() => {
	const electron = require("electron");
	const { remote } = electron;
	const clipboard = electron.clipboard || remote?.clipboard;
	const nativeImage = electron.nativeImage || remote?.nativeImage;
	const { Buffer } = require("buffer");
	const legacy = typeof clipboard?.readHTML === "function";

	const clear = async () => clipboard.clear();
	const readText = async () => clipboard.readText();

	async function writeImage(image) {
		if (typeof clipboard.writeImage === "function") {
			await clipboard.writeImage(image);
			return;
		}
		const Item = electron.ClipboardItem || remote?.ClipboardItem || globalThis.ClipboardItem;
		const png = new Blob([image.toPNG()], { type: "image/png" });
		await clipboard.write([new Item({ "image/png": png })]);
	}

	async function readImage() {
		if (legacy) return clipboard.readImage();
		for (const item of await clipboard.read()) {
			if (!item.types.includes("image/png")) continue;
			const png = await item.getType("image/png");
			return nativeImage.createFromBuffer(Buffer.from(await png.arrayBuffer()));
		}
		return nativeImage.createEmpty();
	}

	// Saves the clipboard contents so restore can put them back.
	async function save() {
		if (legacy) return { text: clipboard.readText(), html: clipboard.readHTML(), rtf: clipboard.readRTF(), image: clipboard.readImage() };
		const items = [];
		for (const item of await clipboard.read()) {
			const data = {};
			for (const type of item.types) data[type] = await item.getType(type);
			items.push({ data, Item: item.constructor });
		}
		return { items };
	}

	async function restore(saved) {
		await clear();
		if (saved.items) {
			if (saved.items.length) await clipboard.write(saved.items.map(({ data, Item }) => new Item(data)));
			return;
		}
		const data = {};
		for (const type of ["text", "html", "rtf"]) if (saved[type]) data[type] = saved[type];
		if (saved.image && !saved.image.isEmpty()) data.image = saved.image;
		if (Object.keys(data).length) await clipboard.write(data);
	}

	window.__icClipboard = { clear, readText, readImage, writeImage, save, restore };
})();
