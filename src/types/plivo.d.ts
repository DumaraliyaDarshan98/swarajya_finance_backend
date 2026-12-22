declare module 'plivo' {
  type Attrs = Record<string, string>;

  export class XmlElement {
    addSpeak(body: string, attrs?: Attrs): XmlElement;
    addPlay(body: string, attrs?: Attrs): XmlElement;
    addWait(attrs?: Attrs): XmlElement;
  }

  export class Response extends XmlElement {
    addRecord(attrs?: Attrs): XmlElement;
    addGetInput(attrs?: Attrs): XmlElement;
    addRedirect(body: string, attrs?: Attrs): XmlElement;
    addHangup(attrs?: Attrs): XmlElement;
    toXML(): string;
  }

  export class Client {
    constructor(authId?: string, authToken?: string, options?: Record<string, unknown>);
    calls: {
      create(
        from: string,
        to: string,
        answerUrl: string,
        params?: Record<string, unknown>,
      ): Promise<Record<string, unknown>>;
      get(callUuid: string): Promise<Record<string, unknown>>;
      hangup(callUuid: string): Promise<unknown>;
    };
    accounts: {
      get(): Promise<Record<string, unknown>>;
    };
  }

  export function validateV3Signature(
    method: string,
    uri: string,
    nonce: string,
    authToken: string,
    signature: string,
    params?: Record<string, string>,
  ): boolean;
}

declare module 'plivo/dist/utils/exceptions' {
  export class AuthenticationError extends Error {}
  export class GeoPermissionError extends Error {}
  export class InvalidRequestError extends Error {}
  export class ResourceNotFoundError extends Error {}
  export class ServerError extends Error {}
}
