# Hyprland configuration for home-manager
# Based on swrneko/dots-next
#
# Единственный источник конфига — ./hyprland/hyprland.lua (Lua API Hyprland 0.57).

{ pkgs, lib, inputs, ... }:
let
  # Убираем mainProgram у пакета hyprland, чтобы mkHyprlandPlugin
  # не наследовал его и не создавал конфликт NIX_MAIN_PROGRAM.
  hyprlandWithoutMainProgram = pkgs.hyprland.overrideAttrs (old: {
    meta = (old.meta or {}) // { mainProgram = null; };
  });

  hyprscroller-ng = pkgs.hyprlandPlugins.mkHyprlandPlugin hyprlandWithoutMainProgram {
    pluginName = "hyprscroller-ng";
    version = "unstable-2026-05-18";

    src = pkgs.fetchFromGitHub {
      owner = "kuroiko0429";
      repo = "hyprscroller-ng";
      rev = "main";
      hash = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; # заглушка
    };

    buildInputs = with pkgs; [
      libdrm
      libinput
      libudev
      pangocairo
      pixman
      wayland
      libxkbcommon
    ];

    nativeBuildInputs = with pkgs; [ cmake pkg-config ];
  };
in {
  wayland.windowManager.hyprland = {
    enable = true;

    # Сам Hyprland ставит NixOS-модуль programs.hyprland (flake input hyprland),
    # пакет из nixpkgs здесь не нужен.
    package = null;

    # xdg-desktop-portal-hyprland регистрирует NixOS-модуль programs.hyprland —
    # повторное подключение даёт коллизию user-юнитов «File exists».
    portalPackage = null;

    configType = "lua";
    systemd.enable = true;
    xwayland.enable = true;

    # В этой ревизии home-manager нет опций extraLuaFiles/sourceFile/configFile,
    # поэтому содержимое репозиториевского Lua вставляется в генерируемый
    # ~/.config/hypr/hyprland.lua через extraConfig.
    extraConfig = lib.fileContents ./hyprland/hyprland.lua;

    # Плагины Hyprland
    plugins = [
      hyprscroller-ng
    ];
  };

  programs.noctalia = {
    enable = true;
    package = pkgs.noctalia;
    settings = ./hyprland/settings.toml;
  };

  # Шрифты
  fonts.fontconfig.enable = true;
  home.packages = with pkgs; [
    xrdb
    xrandr
    xsetroot
    xprop
    xwininfo
    xdg-utils
  ];

  # XDG порталы (только gtk: hyprland-портал уже даёт NixOS-модуль)
  xdg.portal = {
    enable = lib.mkForce true;
    extraPortals = with pkgs; [
      xdg-desktop-portal-gtk
    ];
    configPackages = with pkgs; [
      noctalia
    ];
  };

  # Конфигурационные файлы
  xdg.configFile = {
    # Hyprlock конфиг
    "hypr/hyprlock.conf".source = ./hyprland/hyprlock.conf;
  };
}
