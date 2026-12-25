import { toHex } from "@harmoniclabs/uint8array-utils";
import { MiniProtocol } from "../../MiniProtocol";
import { Multiplexer } from "../Multiplexer";
import { unwrapMultiplexerMessagesRest, wrapMultiplexerMessage } from "../multiplexerMessage";

class FakeSocket {
    destroyed = false;
    connecting = false;
    pending = false;
    private listeners: { [evt: string]: Function[] } = {};

    address() { return { address: "127.0.0.1", family: "IPv4", port: 1 }; }
    write() { return true; }
    end() { return this; }

    on( evt: string, listener: Function ) {
        ( this.listeners[evt] ??= [] ).push( listener );
        return this;
    }
    removeListener( evt: string, listener: Function ) {
        this.listeners[evt] = ( this.listeners[evt] ?? [] ).filter( fn => fn !== listener );
        return this;
    }
    emit( evt: string, value?: any ) {
        for( const fn of this.listeners[evt] ?? [] ) fn( value );
    }
}

describe("multiplexer partial header", () => {
    test("unwrapMultiplexerMessagesRest keeps a header split across chunks and honours subarray offsets", () => {
        const payload = new Uint8Array([ 1, 2, 3 ]);
        const wrapped = wrapMultiplexerMessage( payload, { protocol: MiniProtocol.ChainSync, hasAgency: true } );
        // the first message plus three bytes of the next header
        const both = new Uint8Array( wrapped.length + 8 );
        both.set( wrapped, 0 );
        both.set( wrapped.subarray( 0, 8 ), wrapped.length );

        const first = unwrapMultiplexerMessagesRest( both.subarray( 0, wrapped.length + 3 ) );
        expect( first.messages.length ).toBe( 1 );
        expect( toHex( first.messages[0].payload ) ).toBe( toHex( payload ) );
        expect( toHex( first.rest ) ).toBe( toHex( wrapped.subarray( 0, 3 ) ) );
    });

    test("delivers two messages when the second header arrives split across TCP chunks", () => {
        const fake = new FakeSocket();
        const mplexer = new Multiplexer({
            protocolType: "node-to-node",
            connect: () => fake as any,
        });
        const messages: { payload: string, protocol: number }[] = [];
        const errors: Error[] = [];
        mplexer.on( MiniProtocol.ChainSync, ( payload, header ) => messages.push({ payload: toHex( payload ), protocol: header.protocol }) );
        mplexer.on( "error", err => errors.push( err ) );

        const one = wrapMultiplexerMessage( new Uint8Array([ 1, 2, 3 ]), { protocol: MiniProtocol.ChainSync, hasAgency: true } );
        const two = wrapMultiplexerMessage( new Uint8Array([ 4, 5 ]), { protocol: MiniProtocol.ChainSync, hasAgency: true } );
        const both = new Uint8Array( one.length + two.length );
        both.set( one, 0 );
        both.set( two, one.length );

        const split = one.length + 3; // second segment's 8-byte header is split
        fake.emit( "data", both.slice( 0, split ) );
        fake.emit( "data", both.slice( split ) );

        expect( errors ).toEqual( [] );
        expect( messages ).toEqual([
            { payload: "010203", protocol: MiniProtocol.ChainSync },
            { payload: "0405", protocol: MiniProtocol.ChainSync },
        ]);
    });
});
