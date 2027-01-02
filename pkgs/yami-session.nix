# Изолированная GDM-сессия «Yami (niri)»: desktop shell Yami поверх niri,
# не затрагивающая обычные сессии niri/Hyprland/GNOME и их конфиги.
{ pkgs, yami, ... }:
let
  # Пакет из входа flake (не включаем programs.yami: он меняет GDM на greetd)
  yamiPkg = yami.packages.${pkgs.stdenv.hostPlatform.system}.yami;

  # Скрипт запуска: отдельные XDG-каталоги, чтобы настройки Yami/niri
  # не смешивались с основной сессией niri, и свой конфиг niri с шеллом.
  yami-niri-session = pkgs.writeShellScriptBin "yami-niri-session" ''
    export XDG_CONFIG_HOME="$HOME/.config/yami-session"
    export XDG_DATA_HOME="$HOME/.local/share/yami-session"
    export XDG_STATE_HOME="$HOME/.local/state/yami-session"
    export XDG_CACHE_HOME="$HOME/.cache/yami-session"
    export XDG_CURRENT_DESKTOP="niri:yami"
    export XDG_SESSION_DESKTOP="yami"
    export PATH="${yamiPkg}/bin:${pkgs.niri}/bin:$PATH"

    mkdir -p "$XDG_CONFIG_HOME/niri"
    # yami.kdl создаётся командой `yami niri connect`; optional=true позволяет
    # niri стартовать при первом входе, пока этого файла ещё нет.
    cat > "$XDG_CONFIG_HOME/niri/config.kdl" <<EOF
    include optional=true "$HOME/.config/yami/niri/yami.kdl"
    spawn-at-startup "yami-shell"
    EOF

    exec ${pkgs.niri}/bin/niri-session
  '';

  yami-desktop = pkgs.makeDesktopItem {
    name = "yami";
    desktopName = "Yami (niri)";
    exec = "${yami-niri-session}/bin/yami-niri-session";
    tryExec = "${yamiPkg}/bin/yami-shell";
    type = "Application";
    comment = "Pixel-art Yami shell on niri";
    extraConfig = {
      DesktopNames = "niri";
    };
  };

  # GDM ищет сессии именно в share/wayland-sessions
  yami-session-desktop = pkgs.runCommand "yami-session-desktop" {
    passthru.providedSessions = [ "yami" ];
  } ''
    mkdir -p "$out/share/wayland-sessions"
    cp ${yami-desktop}/share/applications/yami.desktop "$out/share/wayland-sessions/yami.desktop"
  '';
in
{
  inherit yami-niri-session yami-session-desktop;
}
