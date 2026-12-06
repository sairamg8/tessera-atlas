# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Preserve JavaScript bridge methods and Android focus services under R8 release optimization
-keepattributes *Annotation*,JavascriptInterface,Signature,InnerClasses,EnclosingMethod
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.tessera.atlas.MainActivity$AndroidBridge {
    public *;
}
-keepclassmembers class com.tessera.atlas.MainActivity$TesseraAndroidBridge {
    public *;
}
-keep class com.tessera.atlas.MainActivity$AndroidBridge { *; }
-keep class com.tessera.atlas.MainActivity$TesseraAndroidBridge { *; }
-keep class com.tessera.atlas.TesseraFocusService { *; }
-keep class com.tessera.atlas.TesseraAlarmReceiver { *; }
-keep class com.tessera.atlas.FocusBubbleController { *; }
-keep class com.tessera.atlas.FocusNotificationFactory { *; }

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile