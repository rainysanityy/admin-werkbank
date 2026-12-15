/** Typen für den genutzten Teil von guacamole-common-js 1.6.0 (siehe guacamole-common.js). */
declare namespace Guacamole {
  class Status { constructor(code: number, message?: string); code: number; message?: string; isError(): boolean }
  interface Tunnel {
    oninstruction: ((opcode: string, args: string[]) => void) | null;
    onerror: ((status: Status) => void) | null;
    onstatechange: ((state: number) => void) | null;
    receiveTimeout: number;
    unstableThreshold: number;
    connect(data?: string): void;
    disconnect(): void;
  }
  class WebSocketTunnel implements Tunnel {
    constructor(url: string);
    oninstruction: ((opcode: string, args: string[]) => void) | null;
    onerror: ((status: Status) => void) | null;
    onstatechange: ((state: number) => void) | null;
    receiveTimeout: number;
    unstableThreshold: number;
    connect(data?: string): void;
    disconnect(): void;
  }
  class Layer { width: number; height: number }
  class Display {
    getElement(): HTMLElement;
    getWidth(): number;
    getHeight(): number;
    getScale(): number;
    scale(scale: number): void;
    showCursor(shown: boolean): void;
    getDefaultLayer(): Layer;
    onresize: ((width: number, height: number) => void) | null;
    oncursor: ((canvas: HTMLCanvasElement, x: number, y: number) => void) | null;
  }
  class InputStream { onblob: ((data: string) => void) | null; onend: (() => void) | null }
  class OutputStream {}
  class StringReader { constructor(stream: InputStream); ontext: ((text: string) => void) | null; onend: (() => void) | null }
  class StringWriter { constructor(stream: OutputStream); sendText(text: string): void; sendEnd(): void }
  class Client {
    constructor(tunnel: Tunnel);
    connect(data?: string): void;
    disconnect(): void;
    getDisplay(): Display;
    sendSize(width: number, height: number): void;
    sendKeyEvent(pressed: 0 | 1 | boolean, keysym: number): void;
    sendMouseState(state: Mouse.State, applyDisplayScale?: boolean): void;
    createClipboardStream(mimetype: string): OutputStream;
    onstatechange: ((state: number) => void) | null;
    onerror: ((status: Status) => void) | null;
    onclipboard: ((stream: InputStream, mimetype: string) => void) | null;
    onname: ((name: string) => void) | null;
  }
  namespace Mouse {
    class State { x: number; y: number; left: boolean; middle: boolean; right: boolean; up: boolean; down: boolean }
    class Event { state: State; type: string }
  }
  class Mouse {
    constructor(element: HTMLElement);
    onEach(types: string[], listener: (e: Mouse.Event) => void): void;
    on(type: string, listener: (e: Mouse.Event) => void): void;
    setCursor(canvas: HTMLCanvasElement, x: number, y: number): boolean;
  }
  class Keyboard {
    constructor(element?: HTMLElement | Document);
    onkeydown: ((keysym: number) => boolean | void) | null;
    onkeyup: ((keysym: number) => void) | null;
    reset(): void;
  }
  class SessionRecording {
    constructor(source: Blob | Tunnel, refreshInterval?: number);
    connect(data?: string): void;
    disconnect(): void;
    abort(): void;
    getDisplay(): Display;
    isPlaying(): boolean;
    getPosition(): number;
    getDuration(): number;
    play(): void;
    pause(): void;
    seek(position: number, callback?: () => void): void;
    onload: (() => void) | null;
    onerror: ((message: string) => void) | null;
    onprogress: ((duration: number, parsedSize: number) => void) | null;
    onplay: (() => void) | null;
    onpause: (() => void) | null;
    onseek: ((position: number, current: number, total: number) => void) | null;
  }
}
export default Guacamole;
