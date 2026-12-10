import type { Ref } from 'react'
import {
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type TextInputInstance
} from 'react-native'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { composerInputStylesSheet as stylesSheet } from './composer-input-styles'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileTextFieldMic } from '../../dictation/field/use-mobile-field-mic'

type FieldTextInputProps = Omit<
  TextInputProps,
  'style' | 'placeholderTextColor' | 'selectionColor'
> & {
  ref?: Ref<TextInputInstance>
  /** Size, padding and type; the fill and radius are the field's own. */
  style?: StyleProp<TextStyle>
  /** Fork: the screen's dictation mic beside the field, for prose. Off by default. */
  dictation?: boolean
}

// A field drawn on the TextInput itself, for boxes that set their own size.
export function FieldTextInput({
  style,
  dictation = false,
  ...inputProps
}: FieldTextInputProps): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const mic = useMobileTextFieldMic({
    enabled: dictation,
    value: inputProps.value,
    onChangeText: inputProps.onChangeText,
    disabled: inputProps.editable === false
  })
  const field = (
    <TextInput
      placeholderTextColor={colors.textMuted}
      selectionColor={colors.accentBlue}
      {...inputProps}
      style={[styles.fieldInput, style, mic ? { flex: 1 } : null]}
    />
  )
  // The mic sits after the box, on its last line.
  return mic ? (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
      {field}
      {mic}
    </View>
  ) : (
    field
  )
}
