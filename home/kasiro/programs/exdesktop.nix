# exDesktop — форк Telegram Desktop (exteraGram/AyuGram + Python-плагины).
# Бандл (bin + lib + python311 + python/) кладём целиком: клиент ищет ./python
# рядом с бинарником, разрывать нельзя. Обёртка повторяет вендорский лаунчер
# (LD_LIBRARY_PATH=./lib, PYTHONHOME=./python311), но переживает симлинки.
{ pkgs, lib, ... }:
let
  exdesktop = pkgs.stdenv.mkDerivation rec {
    pname = "exdesktop";
    version = "7.5.1.3";

    src = pkgs.fetchurl {
      url = "https://github.com/metawka/exDesktop/releases/download/v${version}/exDesktop-linux-x64.${version}.tar.gz";
      hash = "sha256-rPks3+v9ff2KaWwL7JPvMDUU7kf3rK/hEesUdlaAvjw=";
    };

    sourceRoot = "exDesktop";

    nativeBuildInputs = with pkgs; [ autoPatchelfHook makeWrapper copyDesktopItems ];

    # Зависимости бинарника (Qt слинкован статически) + lib-dynload python311
    buildInputs = with pkgs; [
      stdenv.cc.cc.lib
      glib cairo pango fontconfig freetype libX11 libxcb
      # Звук и dbus — DT_NEEDED самого exDesktop-bin (варнинги autoPatchelf)
      pipewire libpulseaudio alsa-lib dbus
      zlib openssl libffi ncurses sqlite xz bzip2 expat readline
    ];

    dontConfigure = true;
    dontBuild = true;
    dontStrip = true;

    # Встроенный python тянет модули через dlopen — не валим сборку на них
    # autoPatchelfIgnoreMissingDeps = true;
    # RPATH на bundled libpython из ./lib
    appendRunpaths = [ "${placeholder "out"}/lib/exdesktop/lib" ];

    installPhase = ''
      runHook preInstall
      mkdir -p $out/lib/exdesktop
      cp -r . $out/lib/exdesktop/

      makeWrapper $out/lib/exdesktop/exDesktop-bin $out/bin/exdesktop \
        --set PYTHONHOME $out/lib/exdesktop/python311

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
        # Если иконка в доке не сматчится — поменять на "TelegramDesktop"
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
