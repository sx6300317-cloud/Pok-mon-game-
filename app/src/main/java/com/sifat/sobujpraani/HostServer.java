package com.sifat.sobujpraani;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Inet4Address;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * ফোনের ভেতরের ছোট WebSocket সার্ভার। শুধু সংযোগ ধরে আর বার্তা আদান-প্রদান করে;
 * রুম/লবি/কাউন্টডাউনের হিসাব গেম পেজের ভেতরের hub.js করে।
 * Android-এর কিছু ব্যবহার করে না, তাই সাধারণ JDK-তেও পরীক্ষা করা যায়।
 */
public class HostServer {
    public interface Listener {
        void onOpen(int id);
        void onMessage(int id, String text);
        void onClose(int id);
    }

    private static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int MAX_FRAME = 16384;

    private final Listener listener;
    private final Map<Integer, Conn> conns = new ConcurrentHashMap<>();
    private ServerSocket server;
    private volatile boolean running;
    private int nextId = 1;

    public HostServer(Listener l) {
        listener = l;
    }

    public synchronized String start(int port) {
        if (running) return "ok";
        try {
            ServerSocket ss = new ServerSocket();
            ss.setReuseAddress(true);
            ss.bind(new InetSocketAddress(port));
            server = ss;
        } catch (IOException e) {
            return "err:" + e.getMessage();
        }
        running = true;
        daemon("host-accept", this::acceptLoop);
        daemon("host-ping", this::pingLoop);
        return "ok";
    }

    public synchronized void stop() {
        running = false;
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
        }
        for (Conn c : conns.values()) c.close();
    }

    public boolean isRunning() {
        return running;
    }

    public void send(int id, String text) {
        Conn c = conns.get(id);
        if (c != null) c.enqueue(frame(1, text.getBytes(StandardCharsets.UTF_8)));
    }

    public void close(int id) {
        Conn c = conns.get(id);
        if (c != null) c.close();
    }

    private static Thread daemon(String name, Runnable r) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        t.start();
        return t;
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket s = server.accept();
                daemon("host-conn", new Runnable() {
                    @Override
                    public void run() {
                        serve(s);
                    }
                });
            } catch (IOException e) {
                if (!running) return;
            }
        }
    }

    private void pingLoop() {
        while (running) {
            try {
                Thread.sleep(8000);
            } catch (InterruptedException e) {
                return;
            }
            for (Conn c : conns.values()) c.enqueue(frame(9, new byte[0]));
        }
    }

    private static byte[] frame(int op, byte[] data) {
        int n = data.length;
        ByteArrayOutputStream o = new ByteArrayOutputStream(n + 10);
        o.write(128 | op);
        if (n < 126) {
            o.write(n);
        } else if (n < 65536) {
            o.write(126);
            o.write(n >> 8);
            o.write(n & 255);
        } else {
            o.write(127);
            for (int i = 7; i >= 0; i--) o.write(i >= 4 ? 0 : (n >> (i * 8)) & 255);
        }
        o.write(data, 0, n);
        return o.toByteArray();
    }

    // java.util.Base64 Android 8-এর আগে নেই, তাই নিজের ছোট কোড
    private static String b64(byte[] d) {
        final String t = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < d.length; i += 3) {
            int n = (d[i] & 255) << 16 | (i + 1 < d.length ? (d[i + 1] & 255) << 8 : 0) | (i + 2 < d.length ? d[i + 2] & 255 : 0);
            sb.append(t.charAt(n >> 18 & 63)).append(t.charAt(n >> 12 & 63));
            sb.append(i + 1 < d.length ? t.charAt(n >> 6 & 63) : '=').append(i + 2 < d.length ? t.charAt(n & 63) : '=');
        }
        return sb.toString();
    }

    private static String readHeaders(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int last4 = 0, ch;
        while ((ch = in.read()) != -1) {
            b.write(ch);
            last4 = (last4 << 8) | ch;
            if (last4 == 0x0D0A0D0A) break;
            if (b.size() > 8192) throw new IOException("header too big");
        }
        if (ch == -1) throw new IOException("closed");
        return b.toString("ISO-8859-1");
    }

    private void serve(Socket s) {
        Conn c = null;
        try {
            s.setTcpNoDelay(true);
            s.setSoTimeout(30000);
            InputStream raw = new BufferedInputStream(s.getInputStream());
            String head = readHeaders(raw);
            String[] lines = head.split("\r\n");
            String first = lines[0];
            String key = null;
            for (String l : lines) {
                int i = l.indexOf(':');
                if (i > 0 && l.substring(0, i).trim().equalsIgnoreCase("sec-websocket-key")) key = l.substring(i + 1).trim();
            }
            OutputStream out = s.getOutputStream();
            if (key == null || !first.startsWith("GET /ws")) {
                // পরীক্ষার জন্য: হোস্ট খোঁজার সময় এই উত্তর দেখেই বোঝা যায় এটা আমাদের সার্ভার
                byte[] body = "sobuj-host".getBytes(StandardCharsets.UTF_8);
                out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                out.write(body);
                out.flush();
                s.close();
                return;
            }
            String accept = b64(MessageDigest.getInstance("SHA-1").digest((key + GUID).getBytes(StandardCharsets.ISO_8859_1)));
            int id;
            synchronized (this) {
                id = nextId++;
            }
            c = new Conn(id, s, out);
            conns.put(id, c);
            // গেমকে আগে জানানো হয়, তারপর ব্রাউজারকে "সংযোগ হয়েছে" বলা হয়; তাই প্রথম বার্তা হারায় না
            listener.onOpen(id);
            out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
            out.flush();

            DataInputStream in = new DataInputStream(raw);
            long since = System.currentTimeMillis();
            int count = 0;
            while (running && !c.dead) {
                int b0 = in.readUnsignedByte(), b1 = in.readUnsignedByte();
                int op = b0 & 15;
                boolean fin = (b0 & 128) != 0, masked = (b1 & 128) != 0;
                int len = b1 & 127;
                if (len == 126) len = in.readUnsignedShort();
                else if (len == 127) break;
                if (!masked || !fin || len > MAX_FRAME) break;
                byte[] mask = new byte[4];
                in.readFully(mask);
                byte[] data = new byte[len];
                in.readFully(data);
                for (int i = 0; i < len; i++) data[i] ^= mask[i & 3];
                if (op == 8) break;
                if (op == 9) {
                    c.enqueue(frame(10, data));
                    continue;
                }
                if (op != 1) continue;
                long now = System.currentTimeMillis();
                if (now - since > 1000) {
                    since = now;
                    count = 0;
                }
                if (++count > 120) break;
                listener.onMessage(id, new String(data, StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
            else try {
                s.close();
            } catch (IOException ignored) {
            }
        }
    }

    private class Conn {
        final int id;
        final Socket sock;
        final OutputStream out;
        final LinkedBlockingQueue<byte[]> q = new LinkedBlockingQueue<>();
        volatile boolean dead;

        Conn(int id, Socket sock, OutputStream out) {
            this.id = id;
            this.sock = sock;
            this.out = out;
            daemon("host-write-" + id, new Runnable() {
                @Override
                public void run() {
                    writeLoop();
                }
            });
        }

        void enqueue(byte[] f) {
            if (dead) return;
            if (q.size() > 3000) {
                close();
                return;
            }
            q.add(f);
        }

        void writeLoop() {
            try {
                while (!dead) {
                    byte[] f = q.poll(1, TimeUnit.SECONDS);
                    if (f == null) continue;
                    if (f.length == 0) break;
                    out.write(f);
                    if (q.isEmpty()) out.flush();
                }
            } catch (Exception ignored) {
            }
            close();
        }

        void close() {
            synchronized (this) {
                if (dead) return;
                dead = true;
            }
            q.clear();
            q.add(new byte[0]);
            try {
                out.write(frame(8, new byte[0]));
                out.flush();
            } catch (Exception ignored) {
            }
            try {
                sock.close();
            } catch (IOException ignored) {
            }
            if (conns.remove(id) != null) listener.onClose(id);
        }
    }

    /* ---------- নিজের আইপি ও হোস্ট খোঁজা ---------- */

    public static List<String> localIps() {
        List<String> r = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress a : ni.getInterfaceAddresses()) {
                    if (a.getAddress() instanceof Inet4Address) r.add(a.getAddress().getHostAddress());
                }
            }
        } catch (Exception ignored) {
        }
        return r;
    }

    private static Enumeration<NetworkInterface> NetworkInterfaces() throws Exception {
        Enumeration<NetworkInterface> e = NetworkInterface.getNetworkInterfaces();
        return e == null ? Collections.<NetworkInterface>emptyEnumeration() : e;
    }

    /** একই নেটওয়ার্কে (/24) যাদের port-এ আমাদের সার্ভার চলছে, তাদের তালিকা। .1 (হটস্পটের ফোন) আগে। */
    public static List<String> findHosts(final int port) {
        final List<String> mine = localIps();
        final List<String> found = Collections.synchronizedList(new ArrayList<String>());
        List<String> targets = new ArrayList<>();
        for (String ip : mine) {
            String base = ip.substring(0, ip.lastIndexOf('.') + 1);
            for (int i = 1; i <= 254; i++) {
                String t = base + i;
                if (!mine.contains(t) && !targets.contains(t)) targets.add(t);
            }
        }
        // .1 আগে, কারণ ফোনের হটস্পট সাধারণত ওটাই
        Collections.sort(targets, new java.util.Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                int x = Integer.parseInt(a.substring(a.lastIndexOf('.') + 1)), y = Integer.parseInt(b.substring(b.lastIndexOf('.') + 1));
                return (x == 1 ? 0 : 1) - (y == 1 ? 0 : 1);
            }
        });
        ExecutorService ex = Executors.newFixedThreadPool(48);
        for (final String t : targets) {
            ex.execute(new Runnable() {
                @Override
                public void run() {
                    if (probe(t, port)) found.add(t);
                }
            });
        }
        ex.shutdown();
        try {
            ex.awaitTermination(8, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
        }
        ex.shutdownNow();
        List<String> out = new ArrayList<>(found);
        Collections.sort(out, new java.util.Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                int x = Integer.parseInt(a.substring(a.lastIndexOf('.') + 1)), y = Integer.parseInt(b.substring(b.lastIndexOf('.') + 1));
                return (x == 1 ? 0 : 1) - (y == 1 ? 0 : 1);
            }
        });
        return out;
    }

    public static boolean probe(String host, int port) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, port), 450);
            s.setSoTimeout(700);
            OutputStream o = s.getOutputStream();
            o.write(("GET / HTTP/1.0\r\nHost: " + host + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
            o.flush();
            byte[] buf = new byte[256];
            int n = s.getInputStream().read(buf);
            return n > 0 && new String(buf, 0, n, StandardCharsets.ISO_8859_1).contains("200 OK");
        } catch (Exception e) {
            return false;
        }
    }
}
