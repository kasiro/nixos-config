{ inputs, pkgs, ... }: {
  imports = [ inputs.luciole.homeModules.default ];
  programs.luciole = {
    enable = true;
    settings.browser = {
      view_mode = "grid";
      remember_folder_views = false;   # никаких per-folder сюрпризов
      show_preview = true;
      preview_width = 480;             # не 800: окно у тебя 960 px
      keybinds = {
        quick_preview = [ ];           # освобождаем пробел
        open = [ "space" "Return" ];
      };
    };
  };
  home.packages = with pkgs; [
    poppler-utils
    ffmpegthumbnailer
  ];
}
