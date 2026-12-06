{ pkgs, ... }: {
  home.packages = with pkgs; [
    lutris
    (umu-launcher.override {
      extraEnv = {
        PROTONPATH = "${proton-ge-bin.steamcompattool}";
        # Можно также сразу задать префикс, чтобы не создавался в ~/Games/umu/umu-default
        # WINEPREFIX = "$HOME/Games/umu/kimi";
      };
    })
  ];
}
