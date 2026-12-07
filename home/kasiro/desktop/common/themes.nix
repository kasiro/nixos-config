# GTK/QT темы, иконки, курсоры — общие для всех DE (значения по умолчанию)
{ pkgs, lib, ... }:
let
  theme = import ../../../../themes/kasiro/theme.nix;
in {
  # Явно включаем генерацию конфигурации курсора (требование Home Manager >= 25.05)
  home.pointerCursor = {
    enable = true;
    name = theme.cursorTheme;
    size = theme.cursorSize;
    package = pkgs.bibata-cursors;
  };

  gtk = {
    enable = lib.mkDefault true;
    theme = {
      name = lib.mkDefault "Catppuccin-Mocha-Standard-Blue-Dark";
      package = lib.mkDefault pkgs.catppuccin-gtk;
    };
    iconTheme = {
      name = lib.mkDefault "Papirus-Dark";
      package = lib.mkDefault pkgs.papirus-icon-theme;
    };
    colorScheme = lib.mkDefault "dark";
  };

  qt = {
    enable = lib.mkDefault true;
    platformTheme.name = lib.mkDefault "qtct";
    style = lib.mkDefault {
      name = "kvantum";
      package = with pkgs; [
        libsForQt5.qtstyleplugin-kvantum
        qt6Packages.qtstyleplugin-kvantum
        catppuccin-kvantum
      ];
    };
    qt5ctSettings = {
      General = {
        color_scheme = "default";
        style = "kvantum";
      };
      Appearance = {
        style = "kvantum";
        icon_theme = "Papirus-Dark";
        standard_dialogs = "xdgdesktopportal";
      };
      Kvantum = {
        kvantum_theme = "KvArcDark";
      };
    };
    qt6ctSettings = {
      General = {
        color_scheme = "default";
        style = "kvantum";
      };
      Appearance = {
        style = "kvantum";
        icon_theme = "Papirus-Dark";
        standard_dialogs = "xdgdesktopportal";
      };
      Kvantum = {
        kvantum_theme = "KvArcDark";
      };
    };
  };

  # Unset GTK_THEME для всей user-сессии
  home.sessionVariables = {
    GTK_THEME = "";
  };
}
