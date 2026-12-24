import * as Speech from 'expo-speech';

/** Whether the phone's speech engine lacks Norwegian. An engine that will not say counts as fine. */
export async function norwegianVoiceMissing(): Promise<boolean> {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    return voices.length > 0 && !voices.some((voice) => /^(nb|nob|no|nor)\b/i.test(voice.language));
  } catch {
    return false;
  }
}
