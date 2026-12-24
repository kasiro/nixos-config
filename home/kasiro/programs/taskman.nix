{ inputs, ... }: {
  imports = [ inputs.taskman.homeManagerModules.default ];

  programs.taskman = {
    enable = true;
    autostart = false; # declarative ~/.config/autostart/io.github.cet_t.Taskman.desktop
  };
}
