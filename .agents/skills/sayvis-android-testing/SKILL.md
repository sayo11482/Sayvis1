---
name: sayvis-android-testing
description: Analyze and test SAYVIS Android Kotlin and Compose changes using the project's existing local, UI, screenshot, and instrumented test infrastructure.
license: Apache-2.0
metadata:
  source: android/skills
  source-commit: bac232fd02b0855df9275281a2a7a47643768719
  adaptation: Modified and condensed; see LICENSE.txt and the skills README.
---

# Android testing for SAYVIS

This is a **modified, condensed adaptation** of Android's `testing/testing-setup` skill. It is a testing guide, not permission to install frameworks, change architecture, or alter the build.

1. Review `app/build.gradle.kts`, `gradle/libs.versions.toml`, and the existing relevant tests. This checkout already lists JUnit4, Compose test APIs, Robolectric, and Roborazzi; recheck the actual build before making assumptions.
2. Choose focused unit tests for business logic, semantics-based Compose behavior tests for interaction, and screenshot tests for presentation changes where the existing setup supports them. Use fakes for boundary behavior when appropriate.
3. Test loading, error, navigation, accessibility, layout, and state restoration cases as relevant; select a practical range of screen sizes and font scales for changed UI.
4. Distinguish local Robolectric and screenshot tests from instrumented tests on an emulator or device. State explicitly if the Android SDK, Java, Gradle, emulator, device, or a usable network is unavailable.
5. Reuse the current stack. Do **not** automatically add Hilt, Koin, Jacoco, Dropshots, or another test library, nor refactor the app solely because the upstream skill suggests it. Discuss a material new dependency or architectural change with the user first.

Run only relevant available tests, report exact outcomes and skips, and never claim an APK was built or tested on a device without doing so. The original skill and its references are linked at the pinned source in the skills README.
