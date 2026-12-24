import { parseMetres, tr } from '@atlas/core';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { theme } from '../ui/theme';

/** A length in metres, taken when it is finished. Out of range is said, not corrected. */
export function MetresField({
  label,
  hint,
  value,
  range,
  onChange,
  onClear,
  testID,
}: {
  label: string;
  hint: string;
  value: number | null;
  range: { readonly min: number; readonly max: number };
  onChange: (metres: number) => void;
  /** Present where the value may be unknown. */
  onClear?: () => void;
  testID: string;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => setTyped(null), [value]);
  const metres = typed === null ? value : parseMetres(typed, range);
  const empty = typed !== null && typed.trim() === '';
  const wrong = typed !== null && metres === null && !(empty && onClear);
  const commit = () => {
    if (typed === null) return;
    if (metres !== null && metres !== value) onChange(metres);
    else if (empty) onClear?.();
    if (!wrong) setTyped(null);
  };
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <TextInput
          style={[styles.input, wrong && styles.inputWrong]}
          value={typed ?? (value === null ? '' : String(value))}
          onChangeText={setTyped}
          onEndEditing={commit}
          keyboardType="decimal-pad"
          returnKeyType="done"
          selectTextOnFocus
          placeholder="–"
          placeholderTextColor={theme.textMuted}
          accessibilityLabel={tr('{label} in metres. {hint}', { label, hint })}
          testID={testID}
        />
        <Text style={styles.unit}>m</Text>
      </View>
      <Text style={[styles.hint, wrong && styles.hintWrong]} accessibilityLiveRegion="polite">
        {wrong ? tr('Give metres from {min} to {max}', { min: range.min, max: range.max }) : hint}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { flex: 1, gap: 4 },
  label: { color: theme.text, fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  input: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
    borderRadius: 12,
    paddingHorizontal: 12,
    color: theme.text,
    fontSize: 18,
    fontVariant: ['tabular-nums'],
  },
  inputWrong: { borderColor: theme.danger },
  unit: { color: theme.textMuted, fontSize: 15 },
  hint: { color: theme.textMuted, fontSize: 12, lineHeight: 16 },
  hintWrong: { color: theme.danger },
});
