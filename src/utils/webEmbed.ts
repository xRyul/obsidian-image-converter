// The addresses Obsidian looks for, as of 1.16: a YouTube video's and a post's on X
const YOUTUBE = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[\w-]\S*$/;
const X_POST = /^https?:\/\/(?:mobile\.)?(?:twitter|x)\.com\/.+\/\d/;

/** Whether Obsidian shows a web address given as an image, `![](address)`, as a video or a post, not as an image */
export function isWebEmbed(address: string): boolean {
	return YOUTUBE.test(address) || X_POST.test(address);
}
