import { CLASS_NAMES } from '../config';
import { getEmojiByAlias } from '../config/emojis';

/**
 * check if one emoji code is in emojis, return undefined or found emoji
 */
export function validEmoji(text: string) {
    return getEmojiByAlias(text);
}

/**
 * check edit emoji
 */

export function checkEditEmoji(node: HTMLElement) {
    if (node && node.classList.contains(CLASS_NAMES.MU_EMOJI_MARKED_TEXT))
        return node;

    return false;
}
