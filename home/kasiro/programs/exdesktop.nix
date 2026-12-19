# exDesktop — форк Telegram Desktop (exteraGram/AyuGram + Python-плагины).
# Вендорский бинарник НЕЛЬЗЯ трогать patchelf: autoPatchelf/shrink-rpath ломают
# его ELF-раскладку (SIGILL в заголовке ещё до main, подтверждено gdb).
# Поэтому запускаем нетронутый бинарник через явный загрузчик glibc, а библиотеки
# подсовываем через LD_LIBRARY_PATH — как вендорский лаунчер, но с nixpkgs-либами.
{ pkgs, lib, ... }:
let
  # Что нужно бинарнику и его implib-gen стабам (dlopen по soname).
  # wayland/libxkbcommon/libGL/X11 обязательны: без них стаб делает abort.
  runtimeLibs = with pkgs; [
    stdenv.cc.cc.lib
    glib cairo pango fontconfig freetype
    pipewire libpulseaudio alsa-lib dbus
    wayland libxkbcommon
    gtk3
    vulkan-loader
    xkeyboard-config
    # EGL/OpenGL — libglvnd предоставляет libEGL.so.1 и libGL.so.1
    libglvnd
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
    # Все patchelf-хуки выключены: любая перезапись ELF ломает бинарник
    dontStrip = true;
    dontShrinkRPath = true;
    dontAutoPatchelf = true;

    installPhase = ''
      runHook preInstall
      mkdir -p $out/lib/exdesktop
      cp -r . $out/lib/exdesktop/

      # PT_INTERP вендора (/lib64/ld-linux-x86-64.so.2) на NixOS нет,
      # патчить его нельзя — запускаем через загрузчик явно.
      # Bundled lib первым (порядок вендора), затем nixpkgs-библиотеки.
      makeWrapper ${pkgs.glibc}/lib/ld-linux-x86-64.so.2 $out/bin/exdesktop \
        --add-flags "$out/lib/exdesktop/exDesktop-bin" \
        --set PYTHONHOME $out/lib/exdesktop/python311 \
        --set PYTHONNOUSERSITE 1 \
        --set PYTHONPATH "$out/lib/exdesktop/python/site-packages:$out/lib/exdesktop/python/extera:$out/lib/exdesktop/python/tgws:$out/lib/exdesktop/python/tgws/lib" \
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
