import { View, Text as RNText } from 'react-native';
import { MediaAttach } from '../../components/MediaAttach';
import { CategoryPicker } from '../../components/CategoryPicker';
import { Field } from '../../components/kit';
import { tx } from '../../components/primitives';
import { contactIssueMessage } from '../../lib/mask';
import { WRITING_STYLES } from '../../lib/taskBrief';
import { SHOW_TONE } from './constants';
import type { CtxG } from './useAiPostChrome';

export function renderPostStep(s: CtxG) {
  const { t, similar, aiBusy, title, setTitle, description, setDescription, category, setCategory, style, media, setMedia, cancelEnhance, restyle, titleIssue, descIssue, heading, label, chip, card, aiBadge, aiControls } = s;
  return (
    <>
      {heading('Your post', 'We wrote it from what you told us and added a few safety lines. Change anything. This is what workers will read.')}
      <View style={{ marginTop: 20 }}>
        {card(
          // While the AI writes, the fields stay where they are, only dimmed: nothing moves under a finger, and
          // typing in them keeps the person's own words (the AI's answer is then dropped, nothing used up).
          <View style={{ opacity: aiBusy ? 0.45 : 1 }}>
            {aiBadge}
            <Field
              label="Title"
              value={title}
              // Two lines that grow, so a long title shows from its first
              // word; Enter closes the keyboard instead of adding a line.
              onChangeText={(v) => {
                cancelEnhance();
                setTitle(v.replace(/\s*\n+\s*/g, ' '));
              }}
              multiline
              minHeight={40}
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              maxLength={80}
              error={titleIssue ? contactIssueMessage(titleIssue) : null}
            />
            <Field
              label="Description"
              value={description}
              onChangeText={(v) => {
                cancelEnhance();
                setDescription(v);
              }}
              multiline
              minHeight={150}
              style={{ marginTop: 14 }}
              maxLength={1500}
              error={descIssue ? contactIssueMessage(descIssue) : null}
            />
          </View>,
        )}
      </View>
      {aiControls}
      {label('CATEGORY')}
      <CategoryPicker value={category} onChange={setCategory} />
      {SHOW_TONE && !similar ? (
        <>
          {label('HOW IT SOUNDS')}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {WRITING_STYLES.map((s) => chip(s.label, style === s.key, () => restyle(s.key)))}
          </View>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8 })}>Picking a tone rewrites the title and description.</RNText>
        </>
      ) : null}
      {label('PHOTO OR VIDEO · OPTIONAL')}
      <MediaAttach value={media} onChange={setMedia} />
    </>
  );
}
