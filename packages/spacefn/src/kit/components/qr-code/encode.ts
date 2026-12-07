/**
 * A QR code's modules, encoded here so the Kit needs no dependency: byte mode
 * (UTF-8), the smallest version 1–40 the text fits, and the mask with the
 * lowest penalty, as ISO/IEC 18004 describes.
 */

/** How much of the code can be lost and still read: about 7%, 15%, 25% or 30%. */
export type QrLevel = "L" | "M" | "Q" | "H";

// Per level, by version (index 0 unused): error-correction codewords per block, and blocks.
const ECC_PER_BLOCK: Record<QrLevel, ReadonlyArray<number>> = {
	L: [
		-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30,
		30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
	],
	M: [
		-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
		28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
	],
	Q: [
		-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30,
		30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
	],
	H: [
		-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30,
		30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
	],
};
const BLOCKS: Record<QrLevel, ReadonlyArray<number>> = {
	L: [
		-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14,
		15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
	],
	M: [
		-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23,
		25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
	],
	Q: [
		-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34,
		34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
	],
	H: [
		-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35,
		37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
	],
};
const FORMAT_LEVEL: Record<QrLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

const bit = (value: number, i: number) => ((value >>> i) & 1) !== 0;

/** Modules a version holds for data and error correction, after its fixed patterns. */
const rawModules = (version: number) => {
	let n = (16 * version + 128) * version + 64;
	if (version >= 2) {
		const align = Math.floor(version / 7) + 2;
		n -= (25 * align - 10) * align - 55;
		if (version >= 7) n -= 36;
	}
	return n;
};

const dataCodewords = (version: number, level: QrLevel) =>
	Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[level][version]! * BLOCKS[level][version]!;

// Reed–Solomon over GF(2^8) with the polynomial 0x11D.
const multiply = (x: number, y: number) => {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = (z << 1) ^ ((z >>> 7) * 0x11d);
		z ^= ((y >>> i) & 1) * x;
	}
	return z;
};

const divisor = (degree: number) => {
	const result = Array.from<unknown, number>({ length: degree }, (_, i) =>
		i === degree - 1 ? 1 : 0,
	);
	let root = 1;
	for (let i = 0; i < degree; i++) {
		for (let j = 0; j < degree; j++) {
			result[j] = multiply(result[j]!, root);
			if (j + 1 < degree) result[j]! ^= result[j + 1]!;
		}
		root = multiply(root, 0x02);
	}
	return result;
};

const remainder = (data: ReadonlyArray<number>, by: ReadonlyArray<number>) => {
	const result = by.map(() => 0);
	for (const byte of data) {
		const factor = byte ^ result.shift()!;
		result.push(0);
		by.forEach((coefficient, i) => (result[i]! ^= multiply(coefficient, factor)));
	}
	return result;
};

/** The data's codewords with each block's error correction, interleaved as they're placed. */
const withEcc = (data: ReadonlyArray<number>, version: number, level: QrLevel) => {
	const blocks = BLOCKS[level][version]!;
	const eccLength = ECC_PER_BLOCK[level][version]!;
	const raw = Math.floor(rawModules(version) / 8);
	const short = blocks - (raw % blocks);
	const shortLength = Math.floor(raw / blocks);
	const by = divisor(eccLength);
	const all: number[][] = [];
	for (let i = 0, k = 0; i < blocks; i++) {
		const block = data.slice(k, k + shortLength - eccLength + (i < short ? 0 : 1));
		k += block.length;
		const ecc = remainder(block, by);
		if (i < short) block.push(0);
		all.push([...block, ...ecc]);
	}
	const result: number[] = [];
	for (let i = 0; i < all[0]!.length; i++)
		all.forEach((block, j) => {
			// Short blocks have no codeword at the padding they were given.
			if (i !== shortLength - eccLength || j >= short) result.push(block[i]!);
		});
	return result;
};

/** The text's codewords in byte mode, padded to fill `version`. */
const codewords = (bytes: Uint8Array, version: number, level: QrLevel) => {
	const bits: number[] = [];
	const put = (value: number, length: number) => {
		for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
	};
	put(0b0100, 4);
	put(bytes.length, version <= 9 ? 8 : 16);
	for (const byte of bytes) put(byte, 8);
	const capacity = dataCodewords(version, level) * 8;
	put(0, Math.min(4, capacity - bits.length));
	put(0, (8 - (bits.length % 8)) % 8);
	const result: number[] = [];
	for (let i = 0; i < bits.length; i += 8)
		result.push(bits.slice(i, i + 8).reduce((byte, b) => (byte << 1) | b, 0));
	for (let pad = 0xec; result.length < capacity / 8; pad ^= 0xec ^ 0x11) result.push(pad);
	return result;
};

const alignmentPositions = (version: number, size: number) => {
	if (version === 1) return [];
	const count = Math.floor(version / 7) + 2;
	const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
	const result = [6];
	for (let at = size - 7; result.length < count; at -= step) result.splice(1, 0, at);
	return result;
};

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
	(x, y) => (x + y) % 2 === 0,
	(_, y) => y % 2 === 0,
	(x) => x % 3 === 0,
	(x, y) => (x + y) % 3 === 0,
	(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
	(x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
	(x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
	(x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** A penalty for runs, blocks, finder-like patterns and imbalance: the mask with the least wins. */
const penalty = (modules: ReadonlyArray<ReadonlyArray<boolean>>) => {
	const size = modules.length;
	let result = 0;
	const addRun = (length: number, history: number[]) => {
		history.pop();
		history.unshift(history[0] === 0 ? length + size : length);
	};
	const finders = (h: ReadonlyArray<number>) => {
		const n = h[1]!;
		const core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
		return (
			(core && h[0]! >= n * 4 && h[6]! >= n ? 1 : 0) +
			(core && h[6]! >= n * 4 && h[0]! >= n ? 1 : 0)
		);
	};
	const line = (at: (i: number) => boolean) => {
		let color = false;
		let run = 0;
		const history = [0, 0, 0, 0, 0, 0, 0];
		for (let i = 0; i < size; i++) {
			if (at(i) === color) {
				run++;
				if (run === 5) result += 3;
				else if (run > 5) result++;
			} else {
				addRun(run, history);
				if (!color) result += finders(history) * 40;
				color = at(i);
				run = 1;
			}
		}
		if (color) {
			addRun(run, history);
			run = 0;
		}
		addRun(run + size, history);
		result += finders(history) * 40;
	};
	for (let y = 0; y < size; y++) line((x) => modules[y]![x]!);
	for (let x = 0; x < size; x++) line((y) => modules[y]![x]!);
	let dark = 0;
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			const color = modules[y]![x]!;
			if (color) dark++;
			if (
				y < size - 1 &&
				x < size - 1 &&
				color === modules[y]![x + 1] &&
				color === modules[y + 1]![x] &&
				color === modules[y + 1]![x + 1]
			)
				result += 3;
		}
	const total = size * size;
	return result + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
};

/**
 * The modules of `text`'s QR code, row by row, `true` dark. Without its quiet
 * zone: leave 4 modules of space around it.
 */
export const qrModules = (text: string, level: QrLevel = "M"): boolean[][] => {
	const bytes = new TextEncoder().encode(text);
	let version = 1;
	while (4 + (version <= 9 ? 8 : 16) + bytes.length * 8 > dataCodewords(version, level) * 8) {
		if (++version > 40) throw new Error(`Ui.qrCode: ${bytes.length} bytes don't fit a QR code`);
	}
	const size = version * 4 + 17;
	const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
	const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
	const set = (x: number, y: number, dark: boolean) => {
		modules[y]![x] = dark;
		fixed[y]![x] = true;
	};

	for (let i = 0; i < size; i++) {
		set(6, i, i % 2 === 0);
		set(i, 6, i % 2 === 0);
	}
	for (const [cx, cy] of [
		[3, 3],
		[size - 4, 3],
		[3, size - 4],
	] as const)
		for (let dy = -4; dy <= 4; dy++)
			for (let dx = -4; dx <= 4; dx++) {
				const x = cx + dx;
				const y = cy + dy;
				const ring = Math.max(Math.abs(dx), Math.abs(dy));
				if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
			}
	const align = alignmentPositions(version, size);
	align.forEach((ax, i) =>
		align.forEach((ay, j) => {
			// Not over the three finders.
			if (
				(i === 0 && j === 0) ||
				(i === 0 && j === align.length - 1) ||
				(i === align.length - 1 && j === 0)
			)
				return;
			for (let dy = -2; dy <= 2; dy++)
				for (let dx = -2; dx <= 2; dx++)
					set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
		}),
	);

	const format = (mask: number) => {
		const data = (FORMAT_LEVEL[level] << 3) | mask;
		let rem = data;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const bits = ((data << 10) | rem) ^ 0x5412;
		for (let i = 0; i <= 5; i++) set(8, i, bit(bits, i));
		set(8, 7, bit(bits, 6));
		set(8, 8, bit(bits, 7));
		set(7, 8, bit(bits, 8));
		for (let i = 9; i < 15; i++) set(14 - i, 8, bit(bits, i));
		for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(bits, i));
		for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(bits, i));
		set(8, size - 8, true);
	};
	format(0);
	if (version >= 7) {
		let rem = version;
		for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
		const bits = (version << 12) | rem;
		for (let i = 0; i < 18; i++) {
			const a = size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			set(a, b, bit(bits, i));
			set(b, a, bit(bits, i));
		}
	}

	const data = withEcc(codewords(bytes, version, level), version, level);
	let i = 0;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let vertical = 0; vertical < size; vertical++)
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				const y = ((right + 1) & 2) === 0 ? size - 1 - vertical : vertical;
				if (!fixed[y]![x] && i < data.length * 8) {
					modules[y]![x] = bit(data[i >>> 3]!, 7 - (i & 7));
					i++;
				}
			}
	}

	const flip = (mask: number) => {
		for (let y = 0; y < size; y++)
			for (let x = 0; x < size; x++)
				if (!fixed[y]![x] && MASKS[mask]!(x, y)) modules[y]![x] = !modules[y]![x];
	};
	let best = 0;
	let least = Infinity;
	for (let mask = 0; mask < 8; mask++) {
		flip(mask);
		format(mask);
		const score = penalty(modules);
		if (score < least) {
			least = score;
			best = mask;
		}
		flip(mask);
	}
	flip(best);
	format(best);
	return modules;
};
