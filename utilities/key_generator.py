import secrets

def generate_256bit_key():
    """
    Generates a cryptographically secure 256-bit key.
    256 bits = 32 bytes.
    Converted to hex, this results in a 64-character string.
    """
    # Generate 32 random bytes (256 bits)
    token = secrets.token_hex(32)
    return token

if __name__ == "__main__":
    key = generate_256bit_key()
    print("-" * 70)
    print("GENERATEUR DE MASTER KEY (256-BIT)")
    print("-" * 70)
    print(f"Voici votre clé sécurisée à copier dans votre fichier .env :")
    print(f"\nMASTER_KEY={key}\n")
    print("-" * 70)
    print("IMPORTANT : Gardez cette clé secrète. Ne la partagez jamais.")