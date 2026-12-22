const { withMainActivity } = require('expo/config-plugins');

const LAUNCH_LINK = `
  private var resumedOnce = false

  // Android can kill Atlas in the background and keep its task. The next link
  // then recreates this activity with the intent the task was first started
  // with, and delivers the link through onNewIntent before React has a context:
  // React Native drops it, and Linking.getInitialURL() reads the old intent, so
  // the first tap only opened the map. Until the first resume the link *is* the
  // launch intent. Later links arrive as events, and are not stored, or an
  // update restart would open the last one again.
  override fun onNewIntent(intent: Intent) {
    if (!resumedOnce) setIntent(intent)
    super.onNewIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    resumedOnce = true
  }
`;

/** Keep a link that arrives while the activity is being recreated (see LAUNCH_LINK). */
module.exports = function withLaunchLink(config) {
  return withMainActivity(config, (mod) => {
    let source = mod.modResults.contents;
    if (source.includes('resumedOnce')) return mod;
    const importAnchor = 'import android.os.Bundle\n';
    const classAnchor = 'class MainActivity : ReactActivity() {\n';
    if (!source.includes(importAnchor) || !source.includes(classAnchor)) {
      throw new Error('withLaunchLink: MainActivity template changed');
    }
    source = source.replace(importAnchor, `${importAnchor}import android.content.Intent\n`);
    source = source.replace(classAnchor, classAnchor + LAUNCH_LINK);
    mod.modResults.contents = source;
    return mod;
  });
};
