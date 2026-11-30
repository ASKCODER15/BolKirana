import { TextInput as NativeTextInput } from 'react-native';
import type { ComponentProps } from 'react';
import { COLORS } from '../theme';

type Props = ComponentProps<typeof NativeTextInput>;

/** Applies BolKirana's readable placeholder default while allowing explicit overrides. */
export function TextInput(props: Props) {
  return <NativeTextInput placeholderTextColor={COLORS.inputPlaceholder} {...props} />;
}
