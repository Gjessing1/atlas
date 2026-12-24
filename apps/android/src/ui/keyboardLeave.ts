import { Keyboard } from 'react-native';

/** Android has been seen not to report a keyboard that did close. */
const KEYBOARD_TIMEOUT_MS = 400;

/**
 * Run `action` once the keyboard is gone, for anything that takes a focused field off the screen.
 *
 * Removing the field in the same frame as its blur leaves the keyboard up with nothing to own it:
 * the native blur then finds no view (`SearchBar`, v0.268.0). Blur the field first, then call this.
 * Returns a cancel, for a screen that is closed while it waits.
 */
export function afterKeyboardHides(action: () => void): () => void {
  if (!Keyboard.isVisible()) {
    action();
    return () => {};
  }
  const cancel = () => {
    hidden.remove();
    clearTimeout(timer);
  };
  const finish = () => {
    cancel();
    action();
  };
  const hidden = Keyboard.addListener('keyboardDidHide', finish);
  const timer = setTimeout(finish, KEYBOARD_TIMEOUT_MS);
  return cancel;
}
