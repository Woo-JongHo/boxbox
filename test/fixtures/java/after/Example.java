@interface Options {
    int id();
    String title();
    boolean active();
}

@Options(
    id     = 7,
    title  = "x = y",
    active = true
)
class Example {
    enum Mode {
        ON    (1),
        PAUSED(2),
        OFF   (3);
        Mode(int value) {}
    }

    record Page(
        int     id,
        String  title,
        boolean active
    ) {}

    int id          = 1;
    String text     = "start";
    boolean enabled = true;

    Example(
        int     id,
        String  text,
        boolean enabled
    ) {
        this.id      = id;
        this.text    = text;
        this.enabled = enabled;
    }

    int     id() { return id; }
    String  text() { return text; }
    boolean enabled() { return enabled; }

    static int code(Mode mode) {
        return switch (mode) {
            case ON     -> 1;
            case PAUSED -> 2;
            default     -> 3;
        };
    }

    static String render(
        int     id,
        String  title,
        boolean active
    ) {
        int n        = id;
        String label = title;
        boolean ok   = active;

        StringBuilder b = new StringBuilder();
        b.append (label);
        b.insert (0, n);
        b.reverse();
        return b
            .append  (ok)
            .reverse ()
            .toString();
    }

    public static void main(String[] args) {
        Example e = new Example(code(Mode.ON), "Box", true);
        System.out.println(render(e.id(), e.text(), e.enabled()));
    }
}
