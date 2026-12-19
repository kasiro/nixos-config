# exDesktop — форк Telegram Desktop (exteraGram/AyuGram + Python-плагины).
# Вендорский бинарник НЕЛЬЗЯ трогать patchelf: autoPatchelf/shrink-rpath ломают
# его ELF-раскладку (SIGILL в заголовке ещё до main, подтверждено gdb).
# Поэтому запускаем нетронутый бинарник через явный загрузчик glibc, а библиотеки
# подсовываем через LD_LIBRARY_PATH — как вендорский лаунчер, но с nixpkgs-либами.
{ pkgs, lib, ... }:
let
  runtimeLibs = with pkgs; [
    stdenv.cc.cc.lib
    glib cairo pango fontconfig freetype
    pipewire libpulseaudio alsa-lib dbus
    wayland libxkbcommon
    gtk3
    vulkan-loader
    xkeyboard-config
    libglvnd
    # Hunspell для проверки орфографии
    hunspell
    libX11 libxcb libXext libXrandr libXi libXcursor libXinerama libXfixes libXrender
    zlib openssl libffi ncurses sqlite xz bzip2 expat readline
  ];

  exdesktop = pkgs.stdenv.mkDerivation rec {
    pname = "exdesktop";
    version = "7.5.1.3";

    src = pkgs.fetchurl {
      url = "https://github.com/metawka/exDesktop/releases/download/v${version}/exDesktop-linux-x64.${version}.tar.gz";
      hash = "sha256-rPks3+v9ff2KaWwL7JPvMDUU7kf3rK/hEesUdlaAvjw=";
    };

    sourceRoot = "exDesktop";

    nativeBuildInputs = with pkgs; [ makeWrapper copyDesktopItems ];

    dontConfigure = true;
    dontBuild = true;
    dontStrip = true;
    dontShrinkRPath = true;
    dontAutoPatchelf = true;

    installPhase = ''
      runHook preInstall
      mkdir -p $out/lib/exdesktop
      cp -r . $out/lib/exdesktop/

      makeWrapper ${pkgs.glibc}/lib/ld-linux-x86-64.so.2 $out/bin/exdesktop \
        --add-flags "$out/lib/exdesktop/exDesktop-bin" \
        --set PYTHONHOME $out/lib/exdesktop/python311 \
        --set PYTHONNOUSERSITE 1 \
        --set PYTHONPATH "$out/lib/exdesktop/python/site-packages:$out/lib/exdesktop/python/extera:$out/lib/exdesktop/python/tgws:$out/lib/exdesktop/python/tgws/lib" \
        # XKB: где xkbcommon ищет rules/symbols/compose
        --set XKB_CONFIG_ROOT "${pkgs.xkeyboard-config}/share/X11/xkb" \
        # Compose файлы для локалей (ru_RU.UTF-8 и др.)
        --set XCOMPOSEFILE "${pkgs.libX11}/share/X11/locale/compose.dir" \
        --unset QT_STYLE_OVERRIDE \
        --prefix LD_LIBRARY_PATH : "$out/lib/exdesktop/lib:${lib.makeLibraryPath runtimeLibs}"

      install -Dm644 exDesktop.png \
        $out/share/icons/hicolor/256x256/apps/exdesktop.png
      runHook postInstall
    '';

    desktopItems = [
      (pkgs.makeDesktopItem {
        name = "exdesktop";
        desktopName = "exDesktop";
        exec = "exdesktop -- %U";
        icon = "exdesktop";
        categories = [ "Network" "InstantMessaging" "Chat" ];
        mimeTypes = [ "x-scheme-handler/tg" "x-scheme-handler/tonsite" "x-scheme-handler/ton" ];
        startupWMClass = "exDesktop";
      })
    ];

    meta = {
      description = "Telegram Desktop fork: exteraGram/AyuGram features, Python plugins";
      homepage = "https://github.com/metawka/exDesktop";
      license = lib.licenses.gpl3Only;
      platforms = [ "x86_64-linux" ];
      mainProgram = "exdesktop";
    };
  };
in
{
  home.packages = [ exdesktop ];
}
